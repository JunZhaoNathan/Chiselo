import AppKit
import Foundation
import WebKit

final class DirectHTMLLocalStylesheetSaveTest: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    private let editorURL: URL
    private let fixtureDirectory: URL
    private let htmlURL: URL
    private let cssURL: URL
    private let sharedCSSURL: URL
    private let safeFileHistory = SafeFileHistory()
    private var webView: WKWebView?
    private var window: NSWindow?

    init(editorURL: URL, fixtureDirectory: URL, htmlURL: URL, cssURL: URL, sharedCSSURL: URL) {
        self.editorURL = editorURL
        self.fixtureDirectory = fixtureDirectory
        self.htmlURL = htmlURL
        self.cssURL = cssURL
        self.sharedCSSURL = sharedCSSURL
    }

    func start() {
        let controller = WKUserContentController()
        controller.add(self, name: "localStylesheetSave")

        let configuration = WKWebViewConfiguration()
        configuration.userContentController = controller

        let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 920), configuration: configuration)
        webView.navigationDelegate = self
        self.webView = webView
        let window = NSWindow(contentRect: webView.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.contentView = webView
        window.alphaValue = 0.01
        window.ignoresMouseEvents = true
        window.orderBack(nil)
        self.window = window
        webView.loadFileURL(editorURL, allowingReadAccessTo: editorURL.deletingLastPathComponent())

        DispatchQueue.main.asyncAfter(deadline: .now() + 120) { [weak self] in
            self?.fail("Timed out waiting for local stylesheet save result.")
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        do {
            let rawHTML = try String(contentsOf: htmlURL, encoding: .utf8)
            let integrityToken = UUID().uuidString
            let html = injectLocalStylesheetMirrors(
                into: rawHTML,
                relativeTo: htmlURL,
                integrityToken: integrityToken
            )
            guard let data = html.data(using: .utf8) else {
                fail("Could not encode HTML as UTF-8.")
            }

            let base64 = data.base64EncodedString()
            let baseHref = fixtureDirectory.absoluteString
            let baseLiteral = try jsStringLiteral(baseHref)
            let integrityLiteral = try jsStringLiteral(integrityToken)
            let mappingTests = try String(contentsOfFile: "scripts/css-source-writeback-test.js", encoding: .utf8)
            let script = """
            void window.ChiseloEditor.openHTMLFromBase64('\(base64)', \(baseLiteral), { integrityToken: \(integrityLiteral) })
              .then(async () => {
                const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
                await sleep(220);
                const editor = window.ChiseloEditor;
                \(mappingTests)
                if (editor.exportHTMLSavePayload().localStylesheets.length !== 0) {
                  throw new Error('Untouched CSS must never be serialized for save');
                }
                const shared = editor.selectHTML('.shared-style');
                const frame = document.querySelector('iframe.html-frame');
                const sharedNode = frame.contentDocument.querySelector('.shared-style');
                if (frame.contentWindow.getComputedStyle(sharedNode).color !== 'rgb(23, 45, 67)') {
                  throw new Error('Read-only linked CSS must still render in the editor');
                }
                if (shared.style?.writebackKind !== 'inline-style') {
                  throw new Error('Stylesheet outside the document directory must use inline style');
                }
                editor.updateElement({ ...shared, style: { color: 'rgb(90, 80, 70)' } });
                const sharedPayload = editor.exportHTMLSavePayload();
                if (sharedPayload.localStylesheets.length || !sharedPayload.html.includes('rgb(90, 80, 70)')) {
                  throw new Error('Read-only linked CSS edit did not export as an inline style');
                }
                window.webkit.messageHandlers.localStylesheetSave.postMessage({ type: 'shared-save', payload: sharedPayload });
                await editor.command('undo');
                editor.selectHTML('#plain-text');
                editor.setSelectedHTMLText('Only HTML changed');
                if (editor.exportHTMLSavePayload().localStylesheets.length !== 0) {
                  throw new Error('HTML-only edits unexpectedly dirtied linked CSS');
                }
                await editor.command('undo');
                const fallback = editor.selectHTML('#fallback');
                if (fallback.style?.writebackKind !== 'inline-style') throw new Error('Unmappable rule must offer inline fallback');
                editor.updateElement({ ...fallback, style: { color: 'rgb(12, 34, 56)' } });
                const fallbackPayload = editor.exportHTMLSavePayload();
                if (fallbackPayload.localStylesheets.length || !fallbackPayload.html.includes('rgb(12, 34, 56)')) {
                  throw new Error('Inline fallback failed to save without touching CSS');
                }
                await editor.command('undo');
                const selected = editor.selectHTML('.hero-title');
                if (!selected) throw new Error('Could not select .hero-title');
                if (selected.style?.writebackKind !== 'stylesheet-rule') {
                  const fetchDebug = [];
                  for (const sheet of document.querySelector('iframe.html-frame').contentDocument.styleSheets) {
                    if (!sheet.href) continue;
                    try {
                      const response = await fetch(sheet.href);
                      const text = await response.text();
                      fetchDebug.push({ href: sheet.href, ok: response.ok, sample: text.slice(0, 80) });
                    } catch (error) {
                      fetchDebug.push({ href: sheet.href, error: String(error) });
                    }
                  }
                  const styleSheets = [...document.querySelector('iframe.html-frame').contentDocument.styleSheets].map((sheet) => ({
                    href: sheet.href || '',
                    ownerTag: sheet.ownerNode && sheet.ownerNode.tagName,
                    ruleCount: (() => {
                      try { return (sheet.cssRules || []).length; } catch { return -1; }
                    })(),
                    selectors: (() => {
                      try { return [...(sheet.cssRules || [])].map((rule) => rule.selectorText || rule.cssText || '').slice(0, 6); } catch { return []; }
                    })()
                  }));
                  throw new Error(`Expected stylesheet-rule writeback, got ${JSON.stringify(selected.style)} stylesheets=${JSON.stringify(styleSheets)} fetch=${JSON.stringify(fetchDebug)}`);
                }
                if (!String(selected.style?.writebackDetail || '').includes('styles/site.css')) {
                  throw new Error(`Expected writeback detail to mention styles/site.css, got ${selected.style?.writebackDetail}`);
                }
                if (selected.style?.writebackSourceKind !== 'linked-local'
                  || !String(selected.style?.writebackSourceLabel || '').includes('styles/site.css')
                  || !String(selected.style?.writebackSourceURL || '').startsWith('file://')
                  || !String(selected.style?.writebackRuleSnippet || '').includes('.hero-title')
                  || Number(selected.style?.writebackRuleLine || 0) < 1) {
                  throw new Error(`Missing structured writeback metadata: ${JSON.stringify(selected.style)}`);
                }

                editor.updateElement({
                  ...selected,
                  style: {
                    color: 'rgb(190, 40, 60)'
                  }
                });
                await sleep(80);

                const payload = editor.exportHTMLSavePayload(true);
                if (!payload.html.includes('/* inline-after-link */') || !payload.html.includes('.inline-only')) {
                  throw new Error('Inline style after a mirrored link was corrupted');
                }
                if (payload.localStylesheets.length !== 1 || !payload.localStylesheets[0].cssText.includes('/* preserve author comment */')
                  || !payload.localStylesheets[0].cssText.includes('@future-rule preserve { unknown: keep; }')
                  || !payload.localStylesheets[0].cssText.includes('../img/logo.png')) {
                  throw new Error('CSS save lost untouched source or relative URLs: ' + JSON.stringify(payload.localStylesheets));
                }
                await editor.command('undo');
                const undoneCSS = editor.selectHTML('.hero-title').style.writebackRuleSnippet || '';
                if (!undoneCSS.includes('rgb(10, 20, 30)') || undoneCSS.includes('rgb(190, 40, 60)')) {
                  throw new Error('Undo did not restore linked stylesheet');
                }
                await editor.command('redo');
                const encode = text => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
                editor.markSavedFromBase64(encode(payload.html));
                editor.selectHTML('#plain-text');
                editor.setSelectedHTMLText('Text after saving CSS');
                await editor.command('undo');
                if (!(editor.selectHTML('.hero-title').style.writebackRuleSnippet || '').includes('rgb(190, 40, 60)')) {
                  throw new Error('Undo after save resurrected stale linked CSS');
                }
                await editor.command('undo');
                const beforeSave = editor.exportHTMLSavePayload();
                if (beforeSave.localStylesheets.length !== 1 || !beforeSave.localStylesheets[0].cssText.includes('rgb(10, 20, 30)')) {
                  throw new Error('Undo crossing save boundary did not restore CSS on disk');
                }
                await editor.command('redo');
                // Switch away, then restore the retained session and verify Undo.
                const sessionHTML = document.querySelector('iframe.html-frame').contentDocument.documentElement.cloneNode(true);
                for (const node of sessionHTML.querySelectorAll('[data-chiselo-style], base[data-chiselo-base]')) node.remove();
                const mirror = sessionHTML.querySelector('style[data-chiselo-linked-stylesheet-file]');
                mirror.textContent = payload.localStylesheets[0].cssText;
                mirror.dataset.chiseloCssSource = encode(mirror.textContent);
                await editor.openHTMLFromBase64(encode('<p>Another tab</p>'), '');
                await editor.openHTMLFromBase64(encode(sessionHTML.outerHTML), \(baseLiteral), {
                  documentModified: true,
                  dirtyStylesheetFileURLs: payload.dirtyStylesheetFileURLs,
                  historySnapshotBase64: payload.historySnapshotBase64
                });
                if (!editor.getHistoryState().canUndo || !editor.getImportDiagnostics().visualChangeCount) {
                  throw new Error('Tab session lost undo or visual baseline');
                }
                await editor.command('undo');
                if (!(editor.selectHTML('.hero-title').style.writebackRuleSnippet || '').includes('rgb(10, 20, 30)')) {
                  throw new Error('Undo after tab restore failed');
                }
                const inlineFixture = '<html><head><style>/* keep */ .inline { color: green; }</style></head><body><p class="inline">Inline</p><p id="text" style="color:black">Text</p></body></html>';
                for (const history of ['broken', encode(JSON.stringify({ visualBaseline: {} }))]) {
                  await editor.openHTMLFromBase64(encode(inlineFixture), '', { historySnapshotBase64: history });
                  await sleep(400);
                  const restored = JSON.parse(atob(editor.getHistorySnapshotBase64()));
                  if (!restored.visualBaseline?.entries?.length) throw new Error('Invalid retained history suppressed baseline capture');
                }
                const inline = editor.selectHTML('.inline');
                editor.updateElement({ ...inline, style: { color: 'rgb(1, 2, 3)' } });
                editor.markSavedFromBase64(encode(editor.exportHTMLSavePayload().html));
                editor.selectHTML('#text');
                editor.setSelectedHTMLText('After save');
                if (!editor.exportHTMLSavePayload().html.includes('rgb(1, 2, 3)')) throw new Error('Later HTML export lost saved inline CSS');
                await editor.command('undo');
                if (!(editor.selectHTML('.inline').style.writebackRuleSnippet || '').includes('rgb(1, 2, 3)')) throw new Error('Undo lost saved inline CSS');
                if (!editor.getImportDiagnostics().visualChangeCount) throw new Error('Corrupt history suppressed fresh visual baseline');
                window.webkit.messageHandlers.localStylesheetSave.postMessage(payload);
              })
              .catch(error => {
                window.webkit.messageHandlers.localStylesheetSave.postMessage({
                  type: 'error',
                  message: error.message || String(error)
                });
              });
            """

            webView.evaluateJavaScript(script) { [weak self] _, error in
                if let error { self?.fail("JavaScript evaluation failed: \(error)") }
            }
        } catch {
            fail("Could not prepare fixture HTML: \(error.localizedDescription)")
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "localStylesheetSave",
              let body = message.body as? [String: Any] else { return }

        if body["type"] as? String == "error" {
            fail(body["message"] as? String ?? "Unknown JavaScript error.")
        }

        do {
            if body["type"] as? String == "shared-save", let value = body["payload"] {
                let payload = try JSONDecoder().decode(HTMLDocumentSavePayload.self, from: JSONSerialization.data(withJSONObject: value))
                let before = try Data(contentsOf: sharedCSSURL)
                let output = htmlURL.deletingLastPathComponent().appendingPathComponent("inline-fallback.html")
                let result = try persistHTMLDocumentSavePayload(payload, to: output, safeFileHistory: safeFileHistory)
                let saved = try String(contentsOf: output, encoding: .utf8)
                guard result.stylesheetWritebacks.isEmpty,
                      saved.contains("rgb(90, 80, 70)"),
                      saved.contains("../shared.css"),
                      try Data(contentsOf: sharedCSSURL) == before else {
                    fail("Inline fallback did not preserve the shared stylesheet and its link.")
                }
                return
            }
            let data = try JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])
            let payload = try JSONDecoder().decode(HTMLDocumentSavePayload.self, from: data)
            let persistence = try persistHTMLDocumentSavePayload(payload, to: htmlURL, safeFileHistory: safeFileHistory)

            let css = try String(contentsOf: cssURL, encoding: .utf8)
            let html = try String(contentsOf: htmlURL, encoding: .utf8)
            let cssBackup = cssURL.deletingPathExtension().appendingPathExtension("chiselo-backup").appendingPathExtension("css")

            guard css.contains("rgb(190, 40, 60)"),
                  html.contains("styles/site.css"),
                  !html.contains("rgb(190, 40, 60)"),
                  persistence.stylesheetWritebacks.count == 1,
                  persistence.stylesheetWritebacks.first?.snapshotURL != nil,
                  FileManager.default.fileExists(atPath: cssBackup.path) else {
                fail("Persisted HTML/CSS did not match expectations. css=\(css) html=\(html) writebacks=\(persistence.stylesheetWritebacks)")
            }

            let result: [String: Any] = [
                "type": "result",
                "htmlSaved": true,
                "cssSaved": true,
                "stylesheetWritebacks": persistence.stylesheetWritebacks.count,
                "cssSnapshot": persistence.stylesheetWritebacks.first?.snapshotURL?.lastPathComponent ?? "",
                "cssBackup": cssBackup.lastPathComponent
            ]
            if let output = try? JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys]),
               let string = String(data: output, encoding: .utf8) {
                print(string)
                exit(0)
            }

            fail("Could not serialize local stylesheet save result.")
        } catch {
            fail("Local stylesheet save test failed: \(error.localizedDescription)")
        }
    }

    private func jsStringLiteral(_ string: String) throws -> String {
        let data = try JSONEncoder().encode(string)
        return String(data: data, encoding: .utf8) ?? "\"\""
    }

    private func fail(_ message: String) -> Never {
        fputs("Direct HTML local stylesheet save test failed: \(message)\n", stderr)
        exit(1)
    }
}

@main
struct DirectHTMLLocalStylesheetSaveRunner {
    static func main() throws {
        let projectRoot = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        let editorURL = projectRoot
            .appendingPathComponent("Chiselo")
            .appendingPathComponent("Resources")
            .appendingPathComponent("Editor")
            .appendingPathComponent("index.html")

        let fixtureDirectory = FileManager.default.temporaryDirectory
            .appendingPathComponent("chiselo-local-stylesheet-save-\(UUID().uuidString)", isDirectory: true)
        let pagesDirectory = fixtureDirectory.appendingPathComponent("pages", isDirectory: true)
        let stylesDirectory = pagesDirectory.appendingPathComponent("styles", isDirectory: true)
        try FileManager.default.createDirectory(at: stylesDirectory, withIntermediateDirectories: true, attributes: nil)

        let htmlURL = pagesDirectory.appendingPathComponent("index.html")
        let cssURL = stylesDirectory.appendingPathComponent("site.css")
        let sharedCSSURL = fixtureDirectory.appendingPathComponent("shared.css")

        let html = """
        <!doctype html>
        <html lang="zh-CN">
        <head>
          <meta charset="utf-8">
          <title>Local Stylesheet Save Fixture</title>
          <link rel="stylesheet" href="styles/site.css">
          <link rel="stylesheet" href="../shared.css">
          <style>/* inline-after-link */ .inline-only { color: green; }</style>
        </head>
        <body>
          <p id="plain-text" style="color: black">Plain text</p>
          <p id="fallback">Fallback style</p>
          <p class="shared-style">Shared style</p>
          <main class="hero">
            <h1 class="hero-title">Local stylesheet title</h1>
            <p class="hero-copy">Write back to linked CSS.</p>
          </main>
        </body>
        </html>
        """

        let css = """
        /* preserve author comment */
        @future-rule preserve { unknown: keep; }
        @media (max-width: 1px) { .hero-title { color: purple; } .hero-title { color: orange; } }
        #fallback { --tokens: { key: value }; color: red; }
        .hero-title {
          background-image: url('../img/logo.png');
          color: rgb(10, 20, 30);
          font-size: 42px;
        }

        .hero-copy {
          color: rgb(80, 90, 100);
        }
        """

        try html.write(to: htmlURL, atomically: true, encoding: .utf8)
        try css.write(to: cssURL, atomically: true, encoding: .utf8)
        try ".shared-style { color: rgb(23, 45, 67); }".write(to: sharedCSSURL, atomically: true, encoding: .utf8)

        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)

        let test = DirectHTMLLocalStylesheetSaveTest(
            editorURL: editorURL,
            fixtureDirectory: pagesDirectory,
            htmlURL: htmlURL,
            cssURL: cssURL,
            sharedCSSURL: sharedCSSURL
        )
        DispatchQueue.main.async {
            test.start()
        }

        app.run()
    }
}
