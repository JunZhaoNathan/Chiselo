import Foundation

enum SparkleUpdateConfiguration {
    static func isAvailable(in bundle: Bundle) -> Bool {
        isAvailable(bundleURL: bundle.bundleURL, info: bundle.infoDictionary ?? [:])
    }

    static func isAvailable(bundleURL: URL, info: [String: Any]) -> Bool {
        guard bundleURL.pathExtension == "app",
              let version = info["CFBundleShortVersionString"] as? String,
              !version.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let build = info["CFBundleVersion"] as? String,
              !build.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let feed = info["SUFeedURL"] as? String,
              let url = URL(string: feed),
              url.scheme?.lowercased() == "https",
              let host = url.host, !host.isEmpty,
              let publicKey = info["SUPublicEDKey"] as? String,
              let keyData = Data(base64Encoded: publicKey), keyData.count == 32 else {
            return false
        }
        return true
    }
}
