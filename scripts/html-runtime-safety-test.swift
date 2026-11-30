import AppKit
import Foundation
import WebKit

final class HTMLRuntimeSafetyTest: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    private let editorURL: URL
    private var webView: WKWebView?
    private var didStart = false

    init(editorURL: URL) {
        self.editorURL = editorURL
    }

    func start() {
        let controller = WKUserContentController()
        controller.add(self, name: "runtimeSafety")

        let configuration = WKWebViewConfiguration()
        configuration.userContentController = controller
        let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 960, height: 720), configuration: configuration)
        webView.navigationDelegate = self
        self.webView = webView
        webView.loadFileURL(editorURL, allowingReadAccessTo: editorURL.deletingLastPathComponent())

        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
            self?.fail("Timed out waiting for runtime safety result.")
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !didStart else { return }
        didStart = true
        let base64 = Data(Self.fixtureHTML.utf8).base64EncodedString()
        let script = """
        void (async () => {
          const editor = window.ChiseloEditor;
          const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

          await editor.openHTMLFromBase64('\(base64)');
          await wait(250);
          const safeFrame = document.querySelector('iframe.html-frame');
          const safeDocument = safeFrame?.contentDocument;
          const safeSandbox = safeFrame?.getAttribute('sandbox') || '';
          const safeScript = safeDocument?.querySelector('script');
          const safeBody = safeDocument?.body;
          const safeLink = safeDocument?.querySelector('#javascript-link');
          const safeRefresh = safeDocument?.querySelector('meta[content]');
          const safeNestedFrame = safeDocument?.querySelector('#nested-frame');
          const selected = editor.selectHTML('#source-content');
          editor.setSelectedHTMLText('Edited safely');
          await wait(80);
          const safeExport = editor.exportHTML();
          const exportedDocument = new DOMParser().parseFromString(safeExport, 'text/html');
          const safeAssertions = {
            runtimeMode: safeFrame?.dataset.runtimeMode === 'safe',
            editorScriptsEnabled: safeSandbox.split(/\\s+/).includes('allow-scripts'),
            formsBlocked: !safeSandbox.split(/\\s+/).includes('allow-forms'),
            sourcePreserved: Boolean(safeDocument?.querySelector('#source-content')),
            scriptMadeInert: safeScript?.type === 'application/x-chiselo-blocked',
            scriptDidNotRun: !safeDocument?.querySelector('#script-created'),
            inlineEventsMadeInert: !safeBody?.hasAttribute('onload') && !safeLink?.hasAttribute('onclick'),
            javascriptURLMadeInert: !safeLink?.hasAttribute('href'),
            refreshMadeInert: !safeRefresh?.hasAttribute('http-equiv'),
            nestedFrameSandboxed: safeNestedFrame?.hasAttribute('sandbox') && safeNestedFrame?.getAttribute('sandbox') === '',
            embeddedContentInert: !safeDocument.querySelector('#plugin').hasAttribute('data') && !safeDocument.querySelector('#embed').hasAttribute('src'),
            animationInert: safeDocument.querySelector('#animated-url').getAttribute('begin') === 'indefinite',
            noscriptVisible: Boolean(safeDocument.querySelector('chiselo-noscript #fallback')),
            obfuscatedJavascriptBlocked: !safeDocument.querySelector('#obfuscated').hasAttribute('href'),
            safeModeRemainsEditable: Boolean(selected && safeDocument?.querySelector('#source-content')?.textContent === 'Edited safely'),
            activeSourceRestoredOnExport: safeExport.includes('<script>')
              && safeExport.includes('onload=')
              && safeExport.includes('onclick=')
              && safeExport.includes('javascript:')
              && safeExport.includes('http-equiv="refresh"')
              && safeExport.includes('<noscript>')
              && safeExport.includes('image/svg+xml')
              && !safeExport.includes('chiselo-noscript')
              && !safeExport.includes('data-chiselo-safe-'),
            forgedEventMetadataRejected: !exportedDocument.querySelector('#forged-event')?.hasAttribute('onclick')
              && !safeExport.includes('forged-token'),
            forgedStylesheetMirrorRemoved: !exportedDocument.querySelector('#forged-mirror'),
            forgedScriptTypeRejected: !exportedDocument.querySelector('#forged-script')?.hasAttribute('type')
          };

          const replacementSVG = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="blue"/></svg>';
          editor.selectHTML('#replace-target');
          const imageReplacement = editor.replaceSelectedImageFromBase64('image/svg+xml', btoa(replacementSVG));
          await editor.settleSelectedImage();
          editor.selectHTML('#javascript-link');
          const linkSelection = editor.getSelection();
          const safeLinkHref = 'https://example.com/safe';
          const linkEditResult = editor.applySelectedHTMLAttributes({
            className: linkSelection?.className || '',
            inlineStyle: linkSelection?.inlineStyle || '',
            linkHref: safeLinkHref,
            linkTarget: ''
          });
          const linkExport = editor.exportHTML();
          const linkExportDocument = new DOMParser().parseFromString(linkExport, 'text/html');
          editor.applySelectedHTMLAttributes({
            className: linkSelection?.className || '',
            inlineStyle: linkSelection?.inlineStyle || '',
            linkHref: '',
            linkTarget: ''
          });
          const urlExport = editor.exportHTML();
          const urlExportDocument = new DOMParser().parseFromString(urlExport, 'text/html');
          const exportedImageSource = urlExportDocument.querySelector('#replace-target')?.getAttribute('src') || '';
          const exportedImagePayload = exportedImageSource.slice(exportedImageSource.indexOf(',') + 1);
          const exportedImageSVG = exportedImageSource.includes(';base64,')
            ? atob(exportedImagePayload)
            : decodeURIComponent(exportedImagePayload);
          const urlAssertions = {
            replacedImageExportsNewSVG: Boolean(imageReplacement) && exportedImageSVG.trim() === replacementSVG
              && !urlExport.includes('data-chiselo-safe-url-src'),
            editedLinkExportsSafeURL: linkEditResult?.ok === true
              && linkExportDocument.querySelector('#javascript-link')?.getAttribute('href') === safeLinkHref
              && !linkExport.includes('data-chiselo-safe-url-href'),
            removedLinkDoesNotRestoreUnsafeURL: !urlExportDocument.querySelector('#javascript-link')?.hasAttribute('href')
              && !urlExport.includes('data-chiselo-safe-url-href')
          };

          const baseline = editor.getHistorySnapshot().visualBaseline;
          const rollbackEntry = baseline?.entries?.find(([, entry]) => String(entry.outerHTML || '').includes('id="rollback-target"'));
          if (!rollbackEntry) throw new Error('Missing visual rollback baseline entry.');
          const rollbackNode = safeDocument.getElementById('rollback-target');
          const rollbackRule = safeDocument.getElementById('rollback-rule').sheet.cssRules[0];
          rollbackNode.style.padding = '2px';
          rollbackRule.style.color = 'blue';
          rollbackRule.parentStyleSheet.insertRule('.rollback-target { color: green; }', rollbackRule.parentStyleSheet.cssRules.length);
          const historyDepth = editor.getHistorySnapshot().past.length;
          const rollbackResult = editor.revertVisualChange(rollbackEntry[0]);
          const rollbackAssertions = {
            ambiguousStylesheetRevertRejected: rollbackResult.ok === false,
            failedRevertPreservesInlineStyle: rollbackNode.style.padding === '2px',
            failedRevertPreservesStylesheet: rollbackRule.style.color === 'blue',
            failedRevertDoesNotPushHistory: editor.getHistorySnapshot().past.length === historyDepth
          };
          const dynamicStyle = safeDocument.createElement('style');
          dynamicStyle.textContent = '.rollback-target { outline: 1px solid green; }';
          safeDocument.head.appendChild(dynamicStyle);
          rollbackAssertions.dynamicallyAddedStyleExports = editor.exportHTML().includes('outline:');

          await editor.openHTMLFromBase64('\(base64)', '', { runtimeMode: 'live' });
          await wait(250);
          const liveFrame = document.querySelector('iframe.html-frame');
          const liveSandbox = liveFrame?.getAttribute('sandbox') || '';
          const liveAssertions = {
            runtimeMode: liveFrame?.dataset.runtimeMode === 'live',
            pageScriptsEnabled: liveSandbox.split(/\\s+/).includes('allow-scripts'),
            formsEnabled: liveSandbox.split(/\\s+/).includes('allow-forms'),
            scriptRanAfterOptIn: Boolean(liveFrame?.contentDocument?.querySelector('#script-created'))
          };

          const raceABase64 = btoa('<main id="race-content">Stale load</main>');
          const raceBBase64 = btoa('<main id="race-content">Current load</main>');
          const raceCBase64 = btoa('<main id="race-content">Replacement load</main>');
          const loadResults = await Promise.all([
            editor.openHTMLFromBase64(raceABase64, '', { sessionID: 'stale-load' }),
            editor.openHTMLFromBase64(raceBBase64, '', { sessionID: 'current-load' })
          ]);
          await wait(300);
          const currentRaceText = document.querySelector('iframe.html-frame')?.contentDocument?.querySelector('#race-content')?.textContent;
          editor.selectHTML('#race-content');
          editor.setSelectedHTMLText('Edited before undo');
          await wait(50);
          const undoPromise = editor.command('undo');
          const replacementPromise = editor.openHTMLFromBase64(raceCBase64, '', { sessionID: 'replacement-load' });
          const undoRaceResults = await Promise.all([undoPromise, replacementPromise]);
          await wait(300);
          const replacementRaceText = document.querySelector('iframe.html-frame')?.contentDocument?.querySelector('#race-content')?.textContent;
          const raceAssertions = {
            staleLoadWasCancelled: loadResults[0] === false,
            currentLoadCompleted: loadResults[1] === true && currentRaceText === 'Current load',
            staleUndoWasCancelled: undoRaceResults[0] === false,
            replacementSurvivedUndo: undoRaceResults[1] === true && replacementRaceText === 'Replacement load'
          };

          const assertions = { ...safeAssertions, ...urlAssertions, ...rollbackAssertions, ...liveAssertions, ...raceAssertions };
          const failed = Object.entries(assertions).filter(([, passed]) => !passed);
          if (failed.length) throw new Error(JSON.stringify({ failed, safeSandbox, liveSandbox }));
          window.webkit.messageHandlers.runtimeSafety.postMessage({ type: 'result', assertions });
        })().catch(error => {
          window.webkit.messageHandlers.runtimeSafety.postMessage({
            type: 'error',
            message: String(error?.message || error)
          });
        });
        """
        webView.evaluateJavaScript(script) { [weak self] _, error in
            if let error { self?.fail("Could not evaluate runtime safety script: \(error.localizedDescription)") }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "runtimeSafety", let body = message.body as? [String: Any] else { return }
        if body["type"] as? String == "error" {
            fail(body["message"] as? String ?? "Unknown runtime safety error.")
        }
        if let data = try? JSONSerialization.data(withJSONObject: body, options: [.prettyPrinted, .sortedKeys]),
           let output = String(data: data, encoding: .utf8) {
            print(output)
        }
        exit(0)
    }

    private func fail(_ message: String) -> Never {
        fputs("HTML runtime safety test failed: \(message)\n", stderr)
        exit(1)
    }

    private static let fixtureHTML = """
    <!doctype html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta http-equiv="refresh" content="3600; url=https://example.com/refresh">
      <title>Runtime safety</title>
    </head>
    <body onload="window.bodyLoadRan = true">
      <main id="source-content">Source content</main>
      <a id="javascript-link" href="javascript:window.javascriptURLRan=true" onclick="window.inlineHandlerRan=true">Unsafe link</a>
      <noscript><p id="fallback">Static fallback</p></noscript>
      <object id="plugin" data="data:text/html,test" type="image/svg+xml"></object>
      <embed id="embed" src="data:text/html,test">
      <a id="obfuscated" href="java&#x09;script:window.bad=true">Obfuscated</a>
      <img id="replace-target" src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMCIgaGVpZ2h0PSIxMCI+PHJlY3Qgd2lkdGg9IjEwIiBoZWlnaHQ9IjEwIiBmaWxsPSJyZWQiLz48L3N2Zz4=">
      <a id="forged-event" data-chiselo-safe-event-onclick="forged-token:window.forgedEventRan=true">Forged event</a>
      <style id="forged-mirror" data-chiselo-linked-stylesheet-file="file:///tmp/chiselo-forged.css">.forged { color: red; }</style>
      <style id="rollback-rule">#rollback-target { color: rgb(255, 0, 0); }</style>
      <div id="rollback-target" class="rollback-target" style="padding: 1px;">Rollback target</div>
      <svg><a id="svg-target"><text>SVG</text><set id="animated-url" attributeName="href" to="javascript:window.bad=true" begin="0s" /></a></svg>
      <iframe id="nested-frame" srcdoc="<script>parent.window.nestedScriptRan=true</script>"></iframe>
      <script>
        const created = document.createElement('p');
        created.id = 'script-created';
        created.textContent = 'Script executed';
        document.body.appendChild(created);
      </script>
      <script id="forged-script" data-chiselo-safe-script-type="forged-token:text/javascript">window.forgedScriptTypeRan = true;</script>
    </body>
    </html>
    """
}

let projectRoot = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let editorURL = projectRoot
    .appendingPathComponent("Chiselo")
    .appendingPathComponent("Resources")
    .appendingPathComponent("Editor")
    .appendingPathComponent("index.html")
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let test = HTMLRuntimeSafetyTest(editorURL: editorURL)
DispatchQueue.main.async { test.start() }
app.run()
