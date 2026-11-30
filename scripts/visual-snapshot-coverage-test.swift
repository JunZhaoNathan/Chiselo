import AppKit
import Foundation

@main
struct SnapshotCoverageTest {
    static func main() {
        for height: CGFloat in [500, 2000, 7200, 10000, 11001] {
            let viewport: CGFloat = 700
            let offsets = visualSnapshotSegmentOffsets(contentHeight: height, viewportHeight: viewport)
            precondition(offsets.first == 0)
            precondition((offsets.last ?? 0) + viewport >= height)
            for pair in zip(offsets, offsets.dropFirst()) {
                precondition(pair.1 - pair.0 <= viewport, "Gap in long-page snapshot")
            }
        }
        precondition(visualSnapshotSegmentOffsets(contentHeight: .infinity, viewportHeight: 10).isEmpty)
        precondition(visualSnapshotSegmentOffsets(contentHeight: 1e20, viewportHeight: 10).isEmpty)
        print("Long-page snapshot coverage and size bounds OK")
    }
}
