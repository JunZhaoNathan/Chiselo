import AppKit
import Foundation
import WebKit

final class FlowStabilityTest: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    private var webView: WKWebView!
    private var window: NSWindow!
    private var started = false

    func start() {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(self, name: "flowStability")
        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 900), configuration: configuration)
        webView.navigationDelegate = self
        window = NSWindow(contentRect: webView.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = webView
        window.alphaValue = 0.01
        window.ignoresMouseEvents = true
        window.orderFrontRegardless()
        let editor = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("Chiselo/Resources/Editor/index.html")
        webView.loadFileURL(editor, allowingReadAccessTo: editor.deletingLastPathComponent())
        DispatchQueue.main.asyncAfter(deadline: .now() + 90) { self.fail("Timed out") }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !started else { return }
        started = true
        do {
            let script = try String(contentsOfFile: "scripts/direct-html-flow-stability-test.js", encoding: .utf8)
            webView.evaluateJavaScript(script) { _, error in
                if let error { self.fail(error.localizedDescription) }
            }
        } catch { fail(error.localizedDescription) }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let result = message.body as? [String: Any] else { return }
        if let error = result["error"] as? String { fail(error) }
        print("Direct HTML flow stability passed: \(result)")
        exit(0)
    }

    private func fail(_ message: String) -> Never {
        fputs("Flow stability failed: \(message)\n", stderr)
        exit(1)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let test = FlowStabilityTest()
DispatchQueue.main.async { test.start() }
app.run()
