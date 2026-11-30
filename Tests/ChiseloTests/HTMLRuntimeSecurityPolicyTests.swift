import Foundation
import WebKit
import Testing
@testable import Chiselo

struct HTMLRuntimeSecurityPolicyTests {
    @Test
    func testRemoteResourceRulesAreValidAndCoverAllPageResourceTypes() throws {
        let data = Data(HTMLRuntimeSecurityPolicy.remoteResourceBlockingRules.utf8)
        let rules = try #require(JSONSerialization.jsonObject(with: data) as? [[String: Any]])
        let trigger = try #require(rules.first?["trigger"] as? [String: Any])
        let types = Set(try #require(trigger["resource-type"] as? [String]))

        #expect(trigger["url-filter"] as? String == "^https?://")
        #expect(Set(["document", "image", "style-sheet", "script", "font", "media", "svg-document", "raw"]).isSubset(of: types))
        #expect((rules.first?["action"] as? [String: String])?["type"] == "block")
    }

    @Test(.timeLimit(.minutes(1)))
    @MainActor
    func testRemoteResourceRulesCompileInWebKit() async throws {
        let identifier = "ChiseloTests.IsolatedHTML.\(UUID().uuidString)"
        let store = WKContentRuleListStore.default()!
        let ruleList: WKContentRuleList? = try await store.compileContentRuleList(
            forIdentifier: identifier,
            encodedContentRuleList: HTMLRuntimeSecurityPolicy.remoteResourceBlockingRules
        )
        #expect(ruleList != nil)
        try await store.removeContentRuleList(forIdentifier: identifier)
    }

    @Test
    func testIsolatedModeBlocksRemoteSubframeNavigation() {
        let editorURL = URL(fileURLWithPath: "/Applications/Chiselo.app/editor/index.html")

        #expect(!HTMLRuntimeSecurityPolicy.allowsNavigation(
            to: URL(string: "https://example.com/embed"),
            isMainFrame: false,
            mode: .isolated,
            editorURL: editorURL
        ))
        #expect(HTMLRuntimeSecurityPolicy.allowsNavigation(
            to: URL(string: "https://example.com/embed"),
            isMainFrame: false,
            mode: .trusted,
            editorURL: editorURL
        ))
        #expect(HTMLRuntimeSecurityPolicy.allowsNavigation(
            to: URL(string: "data:text/html,preview"),
            isMainFrame: false,
            mode: .isolated,
            editorURL: editorURL
        ))
    }

    @Test
    func testEditorShellCannotBeReplacedByPageNavigation() {
        let editorURL = URL(fileURLWithPath: "/Applications/Chiselo.app/editor/index.html")

        #expect(HTMLRuntimeSecurityPolicy.allowsNavigation(
            to: editorURL,
            isMainFrame: true,
            mode: .trusted,
            editorURL: editorURL
        ))
        #expect(!HTMLRuntimeSecurityPolicy.allowsNavigation(
            to: URL(string: "https://example.com"),
            isMainFrame: true,
            mode: .trusted,
            editorURL: editorURL
        ))
        #expect(!HTMLRuntimeSecurityPolicy.allowsNavigation(
            to: URL(fileURLWithPath: "/tmp/other.html"),
            isMainFrame: true,
            mode: .isolated,
            editorURL: editorURL
        ))
        #expect(!HTMLRuntimeSecurityPolicy.allowsNavigation(
            to: nil,
            isMainFrame: true,
            mode: .isolated,
            editorURL: editorURL
        ))
        #expect(!HTMLRuntimeSecurityPolicy.allowsNavigation(
            to: editorURL,
            isMainFrame: true,
            mode: .isolated,
            editorURL: nil
        ))
        #expect(!HTMLRuntimeSecurityPolicy.isEditorDocumentURL(
            editorURL.appendingPathComponent("#unexpected"),
            editorURL: editorURL
        ))
    }

    @Test
    func testBridgeRejectsUntrustedFramesAndMalformedMessages() {
        let editorURL = URL(fileURLWithPath: "/Applications/Chiselo.app/editor/index.html")
        let otherURL = URL(fileURLWithPath: "/tmp/other.html")
        let supportedTypes = [
            "bridgeReady",
            "selectionChanged",
            "deckChanged",
            "htmlTreeChanged",
            "htmlDiagnosticsChanged",
            "historyChanged",
            "documentDirty",
            "documentClean",
            "requestReplaceImage"
        ]

        for type in supportedTypes {
            #expect(HTMLRuntimeSecurityPolicy.allowsBridgeMessage(
                name: "chiselo",
                body: ["type": type],
                isMainFrame: true,
                frameURL: editorURL,
                documentURL: editorURL,
                mode: .isolated,
                editorURL: editorURL
            ))
        }

        #expect(!HTMLRuntimeSecurityPolicy.allowsBridgeMessage(
            name: "other",
            body: ["type": "bridgeReady"],
            isMainFrame: true,
            frameURL: editorURL,
            documentURL: editorURL,
            mode: .isolated,
            editorURL: editorURL
        ))
        #expect(!HTMLRuntimeSecurityPolicy.allowsBridgeMessage(
            name: "chiselo",
            body: ["type": "bridgeReady"],
            isMainFrame: false,
            frameURL: editorURL,
            documentURL: editorURL,
            mode: .trusted,
            editorURL: editorURL
        ))
        #expect(!HTMLRuntimeSecurityPolicy.allowsBridgeMessage(
            name: "chiselo",
            body: ["type": "bridgeReady"],
            isMainFrame: true,
            frameURL: otherURL,
            documentURL: editorURL,
            mode: .trusted,
            editorURL: editorURL
        ))
        #expect(!HTMLRuntimeSecurityPolicy.allowsBridgeMessage(
            name: "chiselo",
            body: ["type": "bridgeReady"],
            isMainFrame: true,
            frameURL: editorURL,
            documentURL: URL(string: "https://example.com"),
            mode: .trusted,
            editorURL: editorURL
        ))
        #expect(!HTMLRuntimeSecurityPolicy.allowsBridgeMessage(
            name: "chiselo",
            body: ["type": "unknown"],
            isMainFrame: true,
            frameURL: editorURL,
            documentURL: editorURL,
            mode: .isolated,
            editorURL: editorURL
        ))
        #expect(!HTMLRuntimeSecurityPolicy.allowsBridgeMessage(
            name: "chiselo",
            body: ["type": "historyChanged", "undoDepth": Double.infinity],
            isMainFrame: true,
            frameURL: editorURL,
            documentURL: editorURL,
            mode: .isolated,
            editorURL: editorURL
        ))
        #expect(!HTMLRuntimeSecurityPolicy.allowsBridgeMessage(
            name: "chiselo",
            body: "bridgeReady",
            isMainFrame: true,
            frameURL: editorURL,
            documentURL: editorURL,
            mode: .isolated,
            editorURL: editorURL
        ))
    }

    @Test(.timeLimit(.minutes(1)))
    @MainActor
    func testSupersededRequestCompletesOnceAndCannotInstallLateRules() async throws {
        let identifier = "ChiseloTests.SupersededHTML.\(UUID().uuidString)"
        let store = WKContentRuleListStore.default()!
        let compiledLateRuleList = try await store.compileContentRuleList(
            forIdentifier: identifier,
            encodedContentRuleList: HTMLRuntimeSecurityPolicy.remoteResourceBlockingRules
        )
        let lateRuleList = try #require(compiledLateRuleList)
        var callbacks: [(WKContentRuleList?, Error?) -> Void] = []
        let controller = HTMLRuntimeSecurityController { completion in
            callbacks.append(completion)
        }
        let userContentController = WKUserContentController()
        var supersededResults: [Result<Void, Error>] = []
        var trustedResults: [Result<Void, Error>] = []

        controller.apply(.isolated, to: userContentController) { supersededResults.append($0) }
        controller.apply(.trusted, to: userContentController) { trustedResults.append($0) }

        #expect(supersededResults.count == 1)
        #expect(securityError(supersededResults.first) == .requestSuperseded)
        #expect(trustedResults.count == 1)
        #expect(isSuccess(trustedResults.first))

        callbacks.removeFirst()(lateRuleList, nil)
        await Task.yield()

        #expect(supersededResults.count == 1)
        #expect(trustedResults.count == 1)
        #expect(controller.installedRuleList == nil)
        try await store.removeContentRuleList(forIdentifier: identifier)
    }

    @Test(.timeLimit(.minutes(1)))
    @MainActor
    func testCompilationFailureRetainsPreviousRulesUntilTrustedMode() async throws {
        let identifier = "ChiseloTests.RetainedHTML.\(UUID().uuidString)"
        let store = WKContentRuleListStore.default()!
        let compiledRuleList = try await store.compileContentRuleList(
            forIdentifier: identifier,
            encodedContentRuleList: HTMLRuntimeSecurityPolicy.remoteResourceBlockingRules
        )
        let ruleList = try #require(compiledRuleList)
        let compileError = NSError(domain: "ChiseloTests.Security", code: 1)
        var shouldFail = false
        let controller = HTMLRuntimeSecurityController { completion in
            completion(shouldFail ? nil : ruleList, shouldFail ? compileError : nil)
        }
        let userContentController = WKUserContentController()

        let installedResult = await applyAndWait(controller, .isolated, userContentController)
        #expect(isSuccess(installedResult))
        #expect(controller.installedRuleList === ruleList)

        shouldFail = true
        let failedResult = await applyAndWait(controller, .isolated, userContentController)
        #expect(!isSuccess(failedResult))
        if case .failure(let error) = failedResult {
            #expect((error as NSError) === compileError)
        }
        #expect(controller.installedRuleList === ruleList)

        let trustedResult = await applyAndWait(controller, .trusted, userContentController)
        #expect(isSuccess(trustedResult))
        #expect(controller.installedRuleList == nil)
        try await store.removeContentRuleList(forIdentifier: identifier)
    }

    @Test
    @MainActor
    func testMissingCompiledRuleCompletesWithFailure() async {
        let controller = HTMLRuntimeSecurityController { completion in
            completion(nil, nil)
        }
        let userContentController = WKUserContentController()
        var completionCount = 0

        let result = await withCheckedContinuation { continuation in
            controller.apply(.isolated, to: userContentController) { result in
                completionCount += 1
                continuation.resume(returning: result)
            }
        }

        #expect(completionCount == 1)
        #expect(!isSuccess(result))
        #expect(securityError(result) == .ruleListUnavailable)
        #expect(controller.installedRuleList == nil)
    }

    @MainActor
    private func applyAndWait(
        _ controller: HTMLRuntimeSecurityController,
        _ mode: HTMLRuntimeSecurityMode,
        _ userContentController: WKUserContentController
    ) async -> Result<Void, Error> {
        await withCheckedContinuation { continuation in
            controller.apply(mode, to: userContentController) { result in
                continuation.resume(returning: result)
            }
        }
    }

    private func isSuccess(_ result: Result<Void, Error>?) -> Bool {
        guard let result else { return false }
        if case .success = result { return true }
        return false
    }

    private func securityError(_ result: Result<Void, Error>?) -> HTMLRuntimeSecurityError? {
        guard let result, case .failure(let error) = result else { return nil }
        return error as? HTMLRuntimeSecurityError
    }
}
