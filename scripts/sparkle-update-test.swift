import CryptoKit
import Foundation

private struct TestFailure: Error, CustomStringConvertible {
    let description: String
}

@main
struct SparkleUpdateTest {
    static func require(_ condition: Bool, _ message: String) throws {
        if !condition { throw TestFailure(description: message) }
    }

    static func run(_ executable: String, _ arguments: [String], environment: [String: String]? = nil) throws -> (Int32, String) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        process.environment = environment
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        try process.run()
        let output = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return (process.terminationStatus, String(decoding: output, as: UTF8.self))
    }

    static func main() throws {
        let fm = FileManager.default
        let root = URL(fileURLWithPath: fm.currentDirectoryPath)
        let temporary = fm.temporaryDirectory.appendingPathComponent("chiselo-update-test-\(UUID().uuidString)")
        try fm.createDirectory(at: temporary, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: temporary) }

        let release = try JSONSerialization.jsonObject(with: Data(contentsOf: root.appendingPathComponent("config/release.json"))) as! [String: String]
        let version = release["version"]!
        let build = release["buildNumber"]!
        let app = temporary.appendingPathComponent("Chiselo.app")
        let contents = app.appendingPathComponent("Contents")
        let latest = temporary.appendingPathComponent("latest")
        try fm.createDirectory(at: contents, withIntermediateDirectories: true)
        try fm.createDirectory(at: latest, withIntermediateDirectories: true)

        // Ephemeral test keys never enter Keychain or any release output directory.
        let key = Curve25519.Signing.PrivateKey()
        let publicKey = key.publicKey.rawRepresentation.base64EncodedString()
        let feedURL = "https://updates.example.test/chiselo/latest/appcast-arm64.xml"
        let downloadURL = "https://updates.example.test/chiselo/Chiselo-\(version).dmg?build=test&arch=arm64"
        let info: [String: Any] = [
            "CFBundleIdentifier": "com.fangle.chiselo",
            "CFBundleShortVersionString": version, "CFBundleVersion": build,
            "ChiseloBuildFingerprint": "test", "SUFeedURL": feedURL, "SUPublicEDKey": publicKey
        ]
        try require(SparkleUpdateConfiguration.isAvailable(bundleURL: app, info: info), "Complete release configuration was disabled")
        try require(!SparkleUpdateConfiguration.isAvailable(bundleURL: root, info: info), "Raw SwiftPM executable enabled updates")
        try require(!SparkleUpdateConfiguration.isAvailable(bundleURL: app, info: [:]), "Development bundle enabled updates")
        for field in ["CFBundleShortVersionString", "CFBundleVersion", "SUFeedURL", "SUPublicEDKey"] {
            var invalid = info
            invalid.removeValue(forKey: field)
            try require(!SparkleUpdateConfiguration.isAvailable(bundleURL: app, info: invalid), "Missing \(field) enabled updates")
        }
        for (field, value) in [("SUFeedURL", "http://updates.example.test/appcast.xml"), ("SUFeedURL", "https:///"), ("SUPublicEDKey", "invalid-key"), ("CFBundleVersion", " ")] {
            var invalid = info
            invalid[field] = value
            try require(!SparkleUpdateConfiguration.isAvailable(bundleURL: app, info: invalid), "Invalid \(field) enabled updates")
        }
        try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0).write(to: contents.appendingPathComponent("Info.plist"))

        let archive = temporary.appendingPathComponent("Chiselo-\(version).dmg")
        let archiveData = Data("offline signed update payload".utf8)
        try archiveData.write(to: archive)
        let signature = try key.signature(for: archiveData).base64EncodedString()
        let appcast = temporary.appendingPathComponent("Chiselo-\(version)-macOS-arm64-appcast.xml")
        let latestAppcast = latest.appendingPathComponent("appcast-arm64.xml")
        let xml = """
        <?xml version="1.0" encoding="utf-8"?>
        <rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle"><channel><item>
        <sparkle:version>\(build)</sparkle:version>
        <sparkle:shortVersionString>\(version)</sparkle:shortVersionString>
        <enclosure url="\(downloadURL.replacingOccurrences(of: "&", with: "&amp;"))" length="\(archiveData.count)" sparkle:version="\(build)" sparkle:shortVersionString="\(version)" sparkle:edSignature="\(signature)" />
        </item></channel></rss>
        """
        try Data(xml.utf8).write(to: appcast)
        try Data(xml.utf8).write(to: latestAppcast)

        let verifier = temporary.appendingPathComponent("sparkle-tool")
        let compilation = try run("/usr/bin/xcrun", ["swiftc", root.appendingPathComponent("scripts/chiselo-sparkle-tool.swift").path, "-o", verifier.path])
        try require(compilation.0 == 0, "Verifier compilation failed: \(compilation.1)")
        let arguments = ["verify-appcast", "--appcast", appcast.path, "--archive", archive.path, "--public-key", publicKey, "--short-version", version, "--bundle-version", build, "--download-url", downloadURL]
        let valid = try run(verifier.path, arguments)
        try require(valid.0 == 0, "Valid signed archive failed: \(valid.1)")

        let invalidFeeds = [
            xml.replacingOccurrences(of: "<sparkle:version>\(build)</sparkle:version>", with: "<sparkle:version>0</sparkle:version>"),
            xml.replacingOccurrences(of: "<sparkle:shortVersionString>\(version)</sparkle:shortVersionString>", with: "<sparkle:shortVersionString>0.0.0</sparkle:shortVersionString>"),
            xml.replacingOccurrences(of: "length=\"\(archiveData.count)\"", with: "length=\"0\""),
            xml.replacingOccurrences(of: "sparkle:edSignature=", with: "edSignature="),
            xml.replacingOccurrences(of: "http://www.andymatuschak.org/xml-namespaces/sparkle", with: "https://example.test/invalid-namespace"),
            xml.replacingOccurrences(of: "updates.example.test/chiselo/Chiselo", with: "wrong.example.test/chiselo/Chiselo"),
            xml.replacingOccurrences(of: "</channel>", with: "<item><enclosure /></item></channel>")
        ]
        for (index, invalid) in invalidFeeds.enumerated() {
            try Data(invalid.utf8).write(to: appcast)
            let result = try run(verifier.path, arguments)
            try require(result.0 != 0, "Invalid appcast case \(index) was accepted")
        }
        try Data(xml.utf8).write(to: appcast)
        var tampered = archiveData
        tampered[0] ^= 1
        try tampered.write(to: archive)
        try require(try run(verifier.path, arguments).0 != 0, "Same-length archive tampering was accepted")
        try archiveData.write(to: archive)
        var wrongKeyArguments = arguments
        wrongKeyArguments[6] = Curve25519.Signing.PrivateKey().publicKey.rawRepresentation.base64EncodedString()
        try require(try run(verifier.path, wrongKeyArguments).0 != 0, "Wrong signing key was accepted")

        var environment = ProcessInfo.processInfo.environment.filter { !$0.key.hasPrefix("CHISELO_") && !$0.key.hasPrefix("WRANGLER_") }
        environment["OUTPUT_DIR"] = temporary.path
        environment["CHISELO_DOWNLOAD_BASE_URL"] = "https://updates.example.test"
        environment["CHISELO_SPARKLE_FEED_URL"] = feedURL
        environment["CHISELO_DOWNLOAD_URL"] = downloadURL
        environment["CHISELO_PUBLIC_ARCH"] = "arm64"
        // A stub prevents network uploads even if the publish gate regresses.
        let uploadMarker = temporary.appendingPathComponent("upload-attempted")
        let stub = temporary.appendingPathComponent("wrangler-stub")
        try Data("#!/bin/bash\n/usr/bin/touch \"$CHISELO_TEST_UPLOAD_MARKER\"\nexit 99\n".utf8).write(to: stub)
        try fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: stub.path)
        environment["WRANGLER_BIN"] = stub.path
        environment["CHISELO_TEST_UPLOAD_MARKER"] = uploadMarker.path

        let prepared = try run("/bin/bash", [root.appendingPathComponent("scripts/publish-r2-release.sh").path, "--prepare-only"], environment: environment)
        try require(prepared.0 == 0, "Valid offline release preparation failed: \(prepared.1)")
        try require(fm.fileExists(atPath: temporary.appendingPathComponent("chiselo-release.json").path), "Release manifest was not prepared")
        try require(!fm.fileExists(atPath: uploadMarker.path), "Prepare-only attempted an upload")

        let unsigned = try run("/bin/bash", [root.appendingPathComponent("scripts/publish-r2-release.sh").path], environment: environment)
        try require(unsigned.0 != 0, "Publisher accepted an unsigned test artifact")
        try require(!fm.fileExists(atPath: uploadMarker.path), "Publisher uploaded before verifying signing/notarization")

        try Data(invalidFeeds[0].utf8).write(to: appcast)
        try Data(invalidFeeds[0].utf8).write(to: latestAppcast)
        let rejected = try run("/bin/bash", [root.appendingPathComponent("scripts/publish-r2-release.sh").path], environment: environment)
        try require(rejected.0 != 0, "Publisher accepted inconsistent item metadata")
        try require(!fm.fileExists(atPath: uploadMarker.path), "Publisher uploaded before verifying metadata")

        print("Sparkle update checks passed: configuration, signed archives, tampering rejection, offline preparation, and metadata/signing gates before upload (\(version) / \(build)).")
    }
}
