import Foundation
import Testing
@testable import Chiselo

struct HTMLSaveCoordinatorTests {
    @Test
    func testUnchangedHTMLAndStylesheetPayloadIsNotMarkedModified() throws {
        try withFixture { (fixture: Fixture) throws -> Void in
            let payload = HTMLDocumentSavePayload(
                html: fixture.originalHTML,
                localStylesheets: [
                    HTMLLocalStylesheetSavePayload(
                        fileURL: fixture.cssURL.absoluteString,
                        href: "styles/site.css",
                        cssText: fixture.originalCSS
                    )
                ]
            )

            #expect(!htmlDocumentSavePayloadHasChanges(payload, originalHTML: fixture.originalHTML))
        }
    }

    @Test
    func testFailedHTMLCommitRollsBackPreviouslyWrittenStylesheet() throws {
        try withFixture { (fixture: Fixture) throws -> Void in
            let payload = HTMLDocumentSavePayload(
                html: fixture.originalHTML.replacingOccurrences(of: "Before", with: "After"),
                localStylesheets: [
                    HTMLLocalStylesheetSavePayload(
                        fileURL: fixture.cssURL.absoluteString,
                        href: "styles/site.css",
                        cssText: ".title { color: #abcdef; }\n"
                    )
                ]
            )

            do {
                _ = try persistHTMLDocumentSavePayload(
                    payload,
                    to: fixture.htmlURL,
                    safeFileHistory: SafeFileHistory(),
                    commitHandler: { temporaryURL, destinationURL, destinationExists in
                        if destinationURL.standardizedFileURL == fixture.htmlURL.standardizedFileURL {
                            throw InjectedFailure.htmlCommit
                        }
                        try Self.commit(
                            temporaryURL,
                            to: destinationURL,
                            destinationExists: destinationExists
                        )
                    }
                )
                Issue.record("Expected the injected HTML commit failure")
            } catch {
                guard case HTMLSavePersistenceError.transactionFailed(_, let rollbackFailure) = error else {
                    Issue.record("Unexpected error: \(error)")
                    return
                }
                #expect(rollbackFailure == nil)
            }

            #expect(try String(contentsOf: fixture.htmlURL, encoding: .utf8) == fixture.originalHTML)
            #expect(try String(contentsOf: fixture.cssURL, encoding: .utf8) == fixture.originalCSS)
        }
    }

    @Test
    func testFailedCurrentCommitRestoresDestinationAndMetadata() throws {
        try withFixture { (fixture: Fixture) throws -> Void in
            let permissions: NSNumber = 0o640
            let modificationDate = Date(timeIntervalSince1970: 1_600_000_000)
            try FileManager.default.setAttributes(
                [.posixPermissions: permissions, .modificationDate: modificationDate],
                ofItemAtPath: fixture.htmlURL.path
            )
            let payload = HTMLDocumentSavePayload(
                html: fixture.originalHTML.replacingOccurrences(of: "Before", with: "After"),
                localStylesheets: []
            )

            do {
                _ = try persistHTMLDocumentSavePayload(
                    payload,
                    to: fixture.htmlURL,
                    safeFileHistory: SafeFileHistory(),
                    commitHandler: { _, destinationURL, _ in
                        try FileManager.default.removeItem(at: destinationURL)
                        throw InjectedFailure.htmlCommit
                    }
                )
                Issue.record("Expected the injected current-file commit failure")
            } catch {
                guard case HTMLSavePersistenceError.transactionFailed(_, let rollbackFailure) = error else {
                    Issue.record("Unexpected error: \(error)")
                    return
                }
                #expect(rollbackFailure == nil)
            }

            let attributes = try FileManager.default.attributesOfItem(atPath: fixture.htmlURL.path)
            #expect(try String(contentsOf: fixture.htmlURL, encoding: .utf8) == fixture.originalHTML)
            #expect((attributes[.posixPermissions] as? NSNumber)?.intValue == permissions.intValue)
            let restoredDate = try #require(attributes[.modificationDate] as? Date)
            #expect(abs(restoredDate.timeIntervalSince(modificationDate)) < 1)
        }
    }

    @Test
    func testRollbackRemovesFilesCreatedByFailedTransaction() throws {
        try withFixture { (fixture: Fixture) throws -> Void in
            let newCSSURL = fixture.directory.appendingPathComponent("styles", isDirectory: true).appendingPathComponent("new.css")
            let newHTMLURL = fixture.directory.appendingPathComponent("new.html")
            let payload = HTMLDocumentSavePayload(
                html: fixture.originalHTML.replacingOccurrences(of: "Before", with: "After")
                    + "<link rel=\"stylesheet\" href=\"styles/new.css\">\n",
                localStylesheets: [
                    HTMLLocalStylesheetSavePayload(
                        fileURL: newCSSURL.absoluteString,
                        href: "styles/new.css",
                        cssText: ".new { color: red; }\n"
                    )
                ]
            )

            do {
                _ = try persistHTMLDocumentSavePayload(
                    payload,
                    to: newHTMLURL,
                    safeFileHistory: SafeFileHistory(),
                    commitHandler: { temporaryURL, destinationURL, destinationExists in
                        try Self.commit(temporaryURL, to: destinationURL, destinationExists: destinationExists)
                        if destinationURL.standardizedFileURL == newHTMLURL.standardizedFileURL {
                            throw InjectedFailure.htmlCommit
                        }
                    }
                )
                Issue.record("Expected the injected new-file commit failure")
            } catch {
                guard case HTMLSavePersistenceError.transactionFailed(_, let rollbackFailure) = error else {
                    Issue.record("Unexpected error: \(error)")
                    return
                }
                #expect(rollbackFailure == nil)
            }

            #expect(!FileManager.default.fileExists(atPath: newHTMLURL.path))
            #expect(!FileManager.default.fileExists(atPath: newCSSURL.path))
        }
    }

    @Test
    func testConcurrentDestinationChangeAbortsCommitAndPreservesExternalEdit() throws {
        try withFixture { (fixture: Fixture) throws -> Void in
            let externalHTML = "<h1>Edited by another application</h1>\n"
            let payload = HTMLDocumentSavePayload(
                html: fixture.originalHTML.replacingOccurrences(of: "Before", with: "After"),
                localStylesheets: [
                    HTMLLocalStylesheetSavePayload(
                        fileURL: fixture.cssURL.absoluteString,
                        href: "styles/site.css",
                        cssText: ".title { color: #abcdef; }\n"
                    )
                ]
            )

            do {
                _ = try persistHTMLDocumentSavePayload(
                    payload,
                    to: fixture.htmlURL,
                    safeFileHistory: SafeFileHistory(),
                    commitHandler: { temporaryURL, destinationURL, destinationExists in
                        if destinationURL.standardizedFileURL == fixture.cssURL.standardizedFileURL {
                            try externalHTML.write(to: fixture.htmlURL, atomically: true, encoding: .utf8)
                        }
                        try Self.commit(temporaryURL, to: destinationURL, destinationExists: destinationExists)
                    }
                )
                Issue.record("Expected the concurrent HTML edit to abort the transaction")
            } catch {
                guard case HTMLSavePersistenceError.transactionFailed(_, let rollbackFailure) = error else {
                    Issue.record("Unexpected error: \(error)")
                    return
                }
                #expect(rollbackFailure == nil)
            }

            #expect(try String(contentsOf: fixture.htmlURL, encoding: .utf8) == externalHTML)
            #expect(try String(contentsOf: fixture.cssURL, encoding: .utf8) == fixture.originalCSS)
        }
    }

    @Test
    func testRollbackDoesNotOverwriteConcurrentEditAfterCommit() throws {
        try withFixture { (fixture: Fixture) throws -> Void in
            let externalHTML = "<h1>New external version</h1>\n"
            let payload = HTMLDocumentSavePayload(
                html: fixture.originalHTML.replacingOccurrences(of: "Before", with: "After"),
                localStylesheets: []
            )

            do {
                _ = try persistHTMLDocumentSavePayload(
                    payload,
                    to: fixture.htmlURL,
                    safeFileHistory: SafeFileHistory(),
                    commitHandler: { temporaryURL, destinationURL, destinationExists in
                        try Self.commit(temporaryURL, to: destinationURL, destinationExists: destinationExists)
                        try externalHTML.write(to: destinationURL, atomically: true, encoding: .utf8)
                        throw InjectedFailure.htmlCommit
                    }
                )
                Issue.record("Expected the injected HTML commit failure")
            } catch {
                guard case HTMLSavePersistenceError.transactionFailed(_, let rollbackFailure) = error else {
                    Issue.record("Unexpected error: \(error)")
                    return
                }
                #expect(rollbackFailure != nil)
            }

            #expect(try String(contentsOf: fixture.htmlURL, encoding: .utf8) == externalHTML)
        }
    }

    @Test
    func testStylesheetOutsideHTMLReferenceIsRejectedBeforeWrite() throws {
        try withFixture { (fixture: Fixture) throws -> Void in
            let otherCSSURL = fixture.directory.appendingPathComponent("other.css")
            try ".other {}\n".write(to: otherCSSURL, atomically: true, encoding: .utf8)
            let payload = HTMLDocumentSavePayload(
                html: fixture.originalHTML,
                localStylesheets: [
                    HTMLLocalStylesheetSavePayload(
                        fileURL: otherCSSURL.absoluteString,
                        href: "styles/site.css",
                        cssText: ".other { color: red; }\n"
                    )
                ]
            )

            #expect(throws: (any Error).self) {
                try persistHTMLDocumentSavePayload(
                    payload,
                    to: fixture.htmlURL,
                    safeFileHistory: SafeFileHistory()
                )
            }
            #expect(try String(contentsOf: fixture.htmlURL, encoding: .utf8) == fixture.originalHTML)
            #expect(try String(contentsOf: otherCSSURL, encoding: .utf8) == ".other {}\n")
        }
    }

    private enum InjectedFailure: Error {
        case htmlCommit
    }

    private struct Fixture {
        let directory: URL
        let htmlURL: URL
        let cssURL: URL
        let originalHTML: String
        let originalCSS: String
    }

    private func withFixture(_ body: (Fixture) throws -> Void) throws {
        let fileManager = FileManager.default
        let directory = fileManager.temporaryDirectory
            .appendingPathComponent("chiselo-tests-\(UUID().uuidString)", isDirectory: true)
        let stylesDirectory = directory.appendingPathComponent("styles", isDirectory: true)
        try fileManager.createDirectory(at: stylesDirectory, withIntermediateDirectories: true)
        defer { try? fileManager.removeItem(at: directory) }

        let htmlURL = directory.appendingPathComponent("index.html")
        let cssURL = stylesDirectory.appendingPathComponent("site.css")
        let originalHTML = "<!doctype html>\n<link rel=\"stylesheet\" href=\"styles/site.css\">\n<h1>Before</h1>\n"
        let originalCSS = ".title { color: #123456; }\n"
        try originalHTML.write(to: htmlURL, atomically: true, encoding: .utf8)
        try originalCSS.write(to: cssURL, atomically: true, encoding: .utf8)

        try body(Fixture(
            directory: directory,
            htmlURL: htmlURL,
            cssURL: cssURL,
            originalHTML: originalHTML,
            originalCSS: originalCSS
        ))
    }

    private static func commit(
        _ temporaryURL: URL,
        to destinationURL: URL,
        destinationExists: Bool
    ) throws {
        if destinationExists {
            _ = try FileManager.default.replaceItemAt(destinationURL, withItemAt: temporaryURL)
        } else {
            try FileManager.default.moveItem(at: temporaryURL, to: destinationURL)
        }
    }
}
