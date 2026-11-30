import Testing
@testable import Chiselo

struct EditableHTMLRuntimeInjectorTests {
    @Test
    func testReplacingRuntimeRemovesOlderInjectedBlocks() {
        let html = """
        <!doctype html>
        <html><body><main>Keep me</main>
        <style data-chiselo-lite-runtime>.old { color: red; }</style>
        <script defer data-chiselo-lite-runtime>window.oldRuntime = true;</script>
        </body></html>
        """

        let output = replacingSelfEditableHTMLRuntime(in: html, with: Self.runtime)

        #expect(output.contains("<main>Keep me</main>"))
        #expect(!output.contains(".old { color: red; }"))
        #expect(!output.contains("window.oldRuntime"))
        #expect(output.components(separatedBy: "data-chiselo-lite-runtime").count - 1 == 2)
    }

    @Test
    func testReplacingRuntimeIsIdempotent() {
        let first = replacingSelfEditableHTMLRuntime(
            in: "<!doctype html><html><body><p>Text</p></body></html>",
            with: Self.runtime
        )
        let second = replacingSelfEditableHTMLRuntime(in: first, with: Self.runtime)

        #expect(second == first)
    }

    @Test
    func testRuntimeLookingContentInRawTextAndCommentsIsPreserved() {
        let html = """
        <!doctype html>
        <html><head><title>"</body><script data-chiselo-lite-runtime>fake</script>"</title></head>
        <body>
        <!-- </body><style data-chiselo-lite-runtime>fake</style> -->
        <script>const markup = '</body><script data-chiselo-lite-runtime>fake</script>';</script>
        <style>.fake::after { content: '</html><style data-chiselo-lite-runtime>fake</style>'; }</style>
        <main>Keep me</main>
        </body></html>
        """

        let output = replacingSelfEditableHTMLRuntime(in: html, with: Self.runtime)

        #expect(output.contains("<title>\"</body><script data-chiselo-lite-runtime>fake</script>\"</title>"))
        #expect(output.contains("<!-- </body><style data-chiselo-lite-runtime>fake</style> -->"))
        #expect(output.contains("const markup = '</body><script data-chiselo-lite-runtime>fake</script>'"))
        #expect(output.contains("content: '</html><style data-chiselo-lite-runtime>fake</style>'"))
        let runtimeRange = output.range(of: Self.runtime)
        let mainRange = output.range(of: "</main>")
        let bodyRange = output.range(of: "</body>", options: [.backwards])
        if let runtimeRange, let mainRange, let bodyRange {
            #expect(runtimeRange.lowerBound > mainRange.upperBound)
            #expect(runtimeRange.upperBound < bodyRange.lowerBound)
        } else {
            Issue.record("Expected content, runtime, and body closing tag")
        }
    }

    @Test
    func testRuntimeMarkerInsideAnotherAttributeDoesNotRemoveScript() {
        let html = """
        <html><body>
        <script title="example data-chiselo-lite-runtime=value">window.keep = true;</script>
        </body></html>
        """

        let output = replacingSelfEditableHTMLRuntime(in: html, with: Self.runtime)

        #expect(output.contains("window.keep = true"))
        #expect(output.components(separatedBy: "data-chiselo-lite-runtime").count - 1 == 3)
    }

    @Test
    func testQuotedAngleBracketInRuntimeAttributeIsHandled() {
        let html = """
        <html><body>
        <script data-chiselo-lite-runtime title="1 > 0">window.remove = true;</script>
        </body></html>
        """

        let output = replacingSelfEditableHTMLRuntime(in: html, with: Self.runtime)

        #expect(!output.contains("window.remove"))
        #expect(output.contains("window.newRuntime"))
        #expect(output.components(separatedBy: "data-chiselo-lite-runtime").count - 1 == 2)
    }

    private static let runtime = """
    <style data-chiselo-lite-runtime>.new { color: blue; }</style>
    <script data-chiselo-lite-runtime>window.newRuntime = true;</script>
    """
}
