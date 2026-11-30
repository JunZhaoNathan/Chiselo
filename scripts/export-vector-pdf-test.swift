import AppKit
import Foundation
import PDFKit

@main
struct VectorPDFTest {
    @MainActor static var exporter: HTMLRenderExporter?
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.prohibited)
        Task { @MainActor in
            let html = """
            <!doctype html><html><head><meta charset="utf-8"><style>
            html,body { margin:0; padding:0; overflow-y:scroll !important; } .page { width:640px; height:360px; font:24px Helvetica; background:white; position:relative; }
            .scroll { width:200px; height:60px; overflow:scroll; } .scroll p { height:200px; }
            ::-webkit-scrollbar { width:36px; height:36px; background:rgb(255,0,255); }
            ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-track { background:rgb(255,0,255); }
            .edge { position:absolute; right:0; top:0; width:8px; height:360px; background:rgb(0,255,0); }
            </style></head><body>
            <section class="page"><h1>Searchable First Page</h1><a href="https://example.com/report">Report link</a><noscript><p>Static fallback text</p></noscript></section>
            <section class="page"><h1>Distinct Second Page</h1><p>中文矢量文字</p><div class="scroll"><p>Scroll content</p></div><div class="edge"></div><span style="position:absolute; bottom:0; right:20px">Bottom boundary</span></section>
            <script>document.body.textContent='UNSAFE SCRIPT EXECUTED';</script>
            </body></html>
            """
            exporter = HTMLRenderExporter(html: html, baseURL: nil)
            exporter?.renderPDFPages { result in
                do {
                    let pages = try result.get()
                    guard pages.count == 2 else { throw Failure(message: "Expected two pages, got \(pages.count)") }
                    let url = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("outputs/vector-pdf-regression.pdf")
                    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                    try HTMLRenderExporter.writeVectorPDF(pages: pages, to: url)
                    guard let pdf = PDFDocument(url: url), pdf.pageCount == 2,
                          pdf.page(at: 0)?.string?.contains("Searchable First Page") == true,
                          pdf.page(at: 0)?.string?.contains("Static fallback text") == true,
                          pdf.page(at: 1)?.string?.contains("Distinct Second Page") == true,
                          pdf.page(at: 1)?.string?.contains("Bottom boundary") == true,
                          pdf.page(at: 1)?.string?.precomposedStringWithCompatibilityMapping.contains("中文矢量文字") == true,
                          pdf.string?.contains("UNSAFE SCRIPT EXECUTED") == false else {
                        throw Failure(message: "Vector PDF lost text, noscript, safety, or page order")
                    }
                    guard pdf.page(at: 0)?.annotations.contains(where: { $0.url?.absoluteString == "https://example.com/report" }) == true else {
                        throw Failure(message: "PDF hyperlink annotation missing")
                    }
                    let bounds = pdf.page(at: 0)!.bounds(for: .mediaBox)
                    guard abs(bounds.width - 640) < 1, abs(bounds.height - 360) < 1 else {
                        throw Failure(message: "Wrong PDF media box \(bounds)")
                    }
                    let thumbnail = pdf.page(at: 1)!.thumbnail(of: NSSize(width: 640, height: 360), for: .mediaBox)
                    guard let tiff = thumbnail.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff) else {
                        throw Failure(message: "Could not render PDF for scrollbar inspection")
                    }
                    try bitmap.representation(using: .png, properties: [:])?.write(to: url.deletingPathExtension().appendingPathExtension("png"))
                    var scrollbarPixels = 0, edgePixels = 0
                    for y in 0..<bitmap.pixelsHigh {
                        for x in 0..<bitmap.pixelsWide {
                            guard let color = bitmap.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { continue }
                            // PDFKit thumbnails use the host's color profile;
                            // allow conversion while distinguishing saturated
                            // magenta/green from white and grayscale text.
                            if color.redComponent > 0.7 && color.greenComponent < 0.5 && color.blueComponent > 0.7 { scrollbarPixels += 1 }
                            if color.redComponent < 0.6 && color.greenComponent > 0.7 && color.blueComponent < 0.6 { edgePixels += 1 }
                        }
                    }
                    guard scrollbarPixels == 0, edgePixels > 2800 else {
                        throw Failure(message: "PDF contains scrollbar pixels or clipped edge content: \(scrollbarPixels), \(edgePixels); sample=\(String(describing: bitmap.colorAt(x: 636, y: 100))) size=\(bitmap.pixelsWide)x\(bitmap.pixelsHigh)")
                    }
                    print("Vector PDF: ordered searchable pages, clickable link, static safety, hidden nested scrollbars and intact right edge OK")
                    exit(0)
                } catch {
                    fputs("Vector PDF test failed: \(error)\n", stderr)
                    exit(1)
                }
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 40) { exit(2) }
        app.run()
    }
    struct Failure: Error { let message: String }
}
