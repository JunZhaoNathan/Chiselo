import Foundation
import Testing
@testable import Chiselo

struct SnapshotRestoreCoordinatorTests {
    @Test
    func testRestoreAtomicallyReplacesDestination() throws {
        try withFixture { (fixture: Fixture) throws -> Void in
            try restoreSnapshotFile(from: fixture.snapshotURL, to: fixture.destinationURL)

            #expect(try String(contentsOf: fixture.destinationURL, encoding: .utf8) == "snapshot")
            #expect(try String(contentsOf: fixture.snapshotURL, encoding: .utf8) == "snapshot")
        }
    }

    @Test
    func testFailedCommitRestoresOriginalDestination() throws {
        try withFixture { (fixture: Fixture) throws -> Void in
            do {
                try restoreSnapshotFile(
                    from: fixture.snapshotURL,
                    to: fixture.destinationURL,
                    commitHandler: { _, destinationURL, _ in
                        try FileManager.default.removeItem(at: destinationURL)
                        throw InjectedFailure.commit
                    }
                )
                Issue.record("Expected the injected snapshot commit failure")
            } catch {
                guard case SnapshotRestoreError.transactionFailed(_, let rollbackFailure) = error else {
                    Issue.record("Unexpected error: \(error)")
                    return
                }
                #expect(rollbackFailure == nil)
            }

            #expect(try String(contentsOf: fixture.destinationURL, encoding: .utf8) == "original")
            #expect(try String(contentsOf: fixture.snapshotURL, encoding: .utf8) == "snapshot")
        }
    }

    private enum InjectedFailure: Error {
        case commit
    }

    private struct Fixture {
        let destinationURL: URL
        let snapshotURL: URL
    }

    private func withFixture(_ body: (Fixture) throws -> Void) throws {
        let fileManager = FileManager.default
        let directory = fileManager.temporaryDirectory
            .appendingPathComponent("chiselo-restore-tests-\(UUID().uuidString)", isDirectory: true)
        try fileManager.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? fileManager.removeItem(at: directory) }

        let destinationURL = directory.appendingPathComponent("document.html")
        let snapshotURL = directory.appendingPathComponent("snapshot.html")
        try "original".write(to: destinationURL, atomically: true, encoding: .utf8)
        try "snapshot".write(to: snapshotURL, atomically: true, encoding: .utf8)

        try body(Fixture(
            destinationURL: destinationURL,
            snapshotURL: snapshotURL
        ))
    }
}
