import Foundation

private let htmlRawTextElements: Set<String> = [
    "script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript", "plaintext"
]

private struct HTMLStructuralTag {
    var name: String
    var isClosing: Bool
    var hasRuntimeMarker: Bool
    var range: Range<String.Index>
    var elementEnd: Range<String.Index>
}

func replacingSelfEditableHTMLRuntime(in html: String, with runtime: String) -> String {
    let removalRanges = runtimeRemovalRanges(in: html)

    var cleaned = html
    for range in removalRanges.reversed() {
        cleaned.removeSubrange(range)
    }

    let cleanedTags = htmlStructuralTags(in: cleaned)
    let bodyClose = cleanedTags.last { $0.isClosing && $0.name == "body" }
    let rootClose = cleanedTags.last { $0.isClosing && $0.name == "html" }
    let insertionIndex = (bodyClose ?? rootClose)?.range.lowerBound ?? cleaned.endIndex
    return cleaned.replacingCharacters(
        in: insertionIndex..<insertionIndex,
        with: insertionIndex == cleaned.endIndex ? "\(cleaned.isEmpty ? "" : "\n")\(runtime)\n" : "\n\(runtime)\n"
    )
}

private func runtimeRemovalRanges(in html: String) -> [Range<String.Index>] {
    var ranges: [Range<String.Index>] = []
    for tag in htmlStructuralTags(in: html) {
        guard (tag.name == "style" || tag.name == "script") && tag.hasRuntimeMarker else { continue }
        var start = tag.range.lowerBound
        var end = tag.elementEnd.upperBound
        while start > html.startIndex, html[html.index(before: start)].isWhitespace {
            start = html.index(before: start)
        }
        while end < html.endIndex, html[end].isWhitespace {
            end = html.index(after: end)
        }
        ranges.append(start..<end)
    }

    var merged: [Range<String.Index>] = []
    for range in ranges.sorted(by: { $0.lowerBound < $1.lowerBound }) {
        if let last = merged.last, last.upperBound >= range.lowerBound {
            merged[merged.count - 1] = last.lowerBound..<max(last.upperBound, range.upperBound)
        } else {
            merged.append(range)
        }
    }
    return merged
}

private func htmlStructuralTags(in html: String) -> [HTMLStructuralTag] {
    var tags: [HTMLStructuralTag] = []
    var searchStart = html.startIndex

    while searchStart < html.endIndex,
          let tagStart = html.range(of: "<", range: searchStart..<html.endIndex)?.lowerBound {
        let prefix = html[tagStart..<html.endIndex]
        if prefix.hasPrefix("<!--") {
            guard let closeRange = html.range(of: "-->", range: html.index(tagStart, offsetBy: 4)..<html.endIndex) else {
                break
            }
            searchStart = closeRange.upperBound
            continue
        }

        guard let tagEnd = htmlTagEnd(in: html, from: html.index(after: tagStart)) else { break }
        let token = String(html[tagStart..<tagEnd])
        let lower = token.lowercased()
        if lower.hasPrefix("<!") || lower.hasPrefix("<?") {
            searchStart = tagEnd
            continue
        }

        guard let nameMatch = token.range(
            of: #"^<\s*/?\s*([a-z][a-z0-9:-]*)"#,
            options: [.regularExpression, .caseInsensitive]
        ) else {
            searchStart = tagEnd
            continue
        }
        let name = String(token[nameMatch]).split(whereSeparator: { $0 == "<" || $0 == "/" || $0.isWhitespace }).last?.lowercased() ?? ""
        let isClosing = token.range(of: #"^<\s*/"#, options: [.regularExpression]) != nil
        var elementEnd = tagStart..<tagEnd

        if !isClosing, htmlRawTextElements.contains(name) {
            elementEnd = htmlRawTextElementEnd(in: html, name: name, from: tagEnd)
            if name == "plaintext" || elementEnd.lowerBound == html.endIndex {
                tags.append(HTMLStructuralTag(
                    name: name,
                    isClosing: false,
                    hasRuntimeMarker: hasRuntimeAttribute(in: String(token[nameMatch.upperBound...])),
                    range: tagStart..<tagStart,
                    elementEnd: elementEnd
                ))
                break
            }
        }

        tags.append(HTMLStructuralTag(
            name: name,
            isClosing: isClosing,
            hasRuntimeMarker: hasRuntimeAttribute(in: String(token[nameMatch.upperBound...])),
            range: tagStart..<tagStart,
            elementEnd: elementEnd
        ))
        searchStart = elementEnd.upperBound
    }

    return tags
}

private func htmlTagEnd(in html: String, from start: String.Index) -> String.Index? {
    var quote: Character?
    var index = start
    while index < html.endIndex {
        let character = html[index]
        if let currentQuote = quote {
            if character == currentQuote { quote = nil }
        } else if character == "\"" || character == "'" {
            quote = character
        } else if character == ">" {
            return html.index(after: index)
        }
        index = html.index(after: index)
    }
    return nil
}

private func htmlRawTextElementEnd(in html: String, name: String, from start: String.Index) -> Range<String.Index> {
    guard let expression = try? NSRegularExpression(
        pattern: "</\(name)(?=[\\s>])",
        options: [.caseInsensitive]
    ) else { return start..<start }
    let range = NSRange(start..<html.endIndex, in: html)
    guard let match = expression.firstMatch(in: html, range: range),
          let closeStart = Range(match.range, in: html),
          let closeEnd = htmlTagEnd(in: html, from: closeStart.upperBound) else {
        return html.endIndex..<html.endIndex
    }
    return closeStart.lowerBound..<closeEnd
}

private func hasRuntimeAttribute(in source: String) -> Bool {
    let unquoted = source.replacingOccurrences(
        of: "\"[^\"]*\"|'[^']*'",
        with: "",
        options: [.regularExpression]
    )
    return unquoted.range(
        of: #"(?:^|\s)data-chiselo-lite-runtime(?:\s*=|\s|/?>)"#,
        options: [.regularExpression, .caseInsensitive]
    ) != nil
}
