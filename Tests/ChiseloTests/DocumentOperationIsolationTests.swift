import WebKit
import Testing
@testable import Chiselo

@MainActor
@Suite(.serialized)
struct DocumentOperationIsolationTests {
    @Test
    func testTabSwitchIsBlockedUntilHTMLExportCaptureFinishes() async {
        let model = EditorModel()
        let webView = SuspendedJavaScriptWebView()
        model.attachWebView(webView)

        let first = EditorModel.EditorTab(
            id: UUID(),
            title: "first.html",
            url: URL(fileURLWithPath: "/tmp/first.html"),
            mode: "html",
            content: "<h1>First</h1>",
            needsSnapshot: false
        )
        let second = EditorModel.EditorTab(
            id: UUID(),
            title: "second.html",
            url: URL(fileURLWithPath: "/tmp/second.html"),
            mode: "html",
            content: "<h1>Second</h1>",
            needsSnapshot: false
        )
        model.tabs = [first, second]
        model.activeTabID = first.id
        model.prepareDocumentOperationForTesting()

        model.exportHTML()
        #expect(model.isDocumentOperationInProgress)

        model.activateTab(second.id)
        #expect(model.activeTabID == first.id)

        webView.completeJavaScript(error: InjectedFailure.capture)
        await Task.yield()
        await Task.yield()

        #expect(!model.isDocumentOperationInProgress)
        model.activateTab(second.id)
        #expect(model.activeTabID == first.id)
        webView.completeJavaScript(result: #"{"html":"<h1>First</h1>","localStylesheets":[],"historySnapshotBase64":"e30="}"#)
        await Task.yield()
        await Task.yield()
        #expect(model.activeTabID == second.id)
        #expect(model.tabs[0].historySnapshotBase64 == "e30=")
    }

    @Test
    func testModeSwitchReleasesOperationLockAfterSnapshotAndPolicyFailures() async {
        let model = EditorModel()
        let webView = SuspendedJavaScriptWebView()
        model.attachWebView(webView)

        let tab = EditorModel.EditorTab(
            id: UUID(), title: "edited.html", url: nil, mode: "html",
            content: "<h1>Unsaved edits</h1>", originalContent: "<h1>Original</h1>",
            runtimeMode: .live, needsSnapshot: true, hasUnsavedChanges: true
        )
        model.tabs = [tab]
        model.activeTabID = tab.id
        model.documentMode = "html"
        model.prepareDocumentOperationForTesting()

        model.setActiveHTMLRuntimeMode(.safe)
        #expect(model.isDocumentOperationInProgress)
        webView.completeJavaScript(error: InjectedFailure.capture)
        await Task.yield()
        await Task.yield()
        #expect(!model.isDocumentOperationInProgress)
        #expect(model.tabs[0].runtimeMode == .live)
        #expect(model.tabs[0].content == tab.content)
        #expect(model.tabs[0].hasUnsavedChanges)

        model.setActiveHTMLRuntimeMode(.safe)
        #expect(model.isDocumentOperationInProgress)
        webView.completeJavaScript(result: #"{"html":"<h1>Unsaved edits</h1>","localStylesheets":[]}"#)
        await Task.yield()
        await Task.yield()
        #expect(!model.isDocumentOperationInProgress)
        #expect(model.status.contains("无法切换运行模式"))
        #expect(model.tabs[0].runtimeMode == .live)
        #expect(model.tabs[0].hasUnsavedChanges)

        model.exportHTML()
        #expect(model.isDocumentOperationInProgress)
        webView.completeJavaScript(error: InjectedFailure.capture)
        await Task.yield()
        await Task.yield()
        #expect(!model.isDocumentOperationInProgress)
    }

    @Test
    func testEditableConversionFailurePreservesSourceTabState() async {
        let model = EditorModel()
        let webView = SuspendedJavaScriptWebView()
        model.attachWebView(webView)

        let source = EditorModel.EditorTab(
            id: UUID(),
            title: "edited.html",
            url: URL(fileURLWithPath: "/tmp/edited.html"),
            mode: "html",
            content: "<h1>Unsaved source</h1>",
            originalContent: "<h1>Original source</h1>",
            needsSnapshot: false,
            hasUnsavedChanges: true
        )
        model.tabs = [source]
        model.activeTabID = source.id
        model.documentMode = "html"
        model.prepareDocumentOperationForTesting()

        model.freezeCurrentHTMLLayout()
        #expect(model.isDocumentOperationInProgress)

        webView.completeJavaScript(result: "<h1>Exported snapshot</h1>")
        await Task.yield()
        await Task.yield()
        webView.completeJavaScript(error: InjectedFailure.conversion)
        await Task.yield()
        await Task.yield()

        #expect(!model.isDocumentOperationInProgress)
        #expect(model.tabs.count == 1)
        #expect(model.tabs[0].content == source.content)
        #expect(model.tabs[0].originalContent == source.originalContent)
        #expect(model.tabs[0].hasUnsavedChanges)
    }

    @Test
    func testStaleBridgeSessionCannotChangeActiveTabDirtyState() {
        let model = EditorModel()
        let tab = EditorModel.EditorTab(
            id: UUID(),
            title: "dirty.html",
            url: URL(fileURLWithPath: "/tmp/dirty.html"),
            mode: "html",
            content: "<h1>Dirty</h1>",
            needsSnapshot: true,
            hasUnsavedChanges: true
        )
        model.tabs = [tab]
        model.activeTabID = tab.id

        model.handleBridgeMessage(["type": "documentDirty", "sessionID": "stale-session"])
        model.handleBridgeMessage(["type": "documentClean", "sessionID": "stale-session"])

        #expect(model.tabs[0].hasUnsavedChanges)
        #expect(model.tabs[0].needsSnapshot)
    }

    private enum InjectedFailure: Error {
        case capture
        case conversion
    }
}

@MainActor
private final class SuspendedJavaScriptWebView: WKWebView {
    private var pendingCompletion: ((Any?, Error?) -> Void)?

    override func evaluateJavaScript(
        _ javaScriptString: String,
        completionHandler: (@MainActor @Sendable (Any?, (any Error)?) -> Void)? = nil
    ) {
        pendingCompletion = completionHandler
    }

    func completeJavaScript(result: Any? = nil, error: Error? = nil) {
        let completion = pendingCompletion
        pendingCompletion = nil
        completion?(result, error)
    }
}
