import Foundation

/// Pure-Foundation HTTP Range header parser with overflow-safe bounds handling.
enum ByteRange {
    static func parse(_ header: String, totalLength: Int) -> Range<Int>? {
        guard totalLength > 0 else { return nil }
        let trimmed = header.trimmingCharacters(in: .whitespaces)
        guard trimmed.lowercased().hasPrefix("bytes=") else { return nil }
        let spec = trimmed.dropFirst(6).split(separator: ",", maxSplits: 1).first.map(String.init) ?? ""
        let parts = spec.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 2 else { return nil }

        let startStr = parts[0].trimmingCharacters(in: .whitespaces)
        let endStr = parts[1].trimmingCharacters(in: .whitespaces)

        if startStr.isEmpty {
            guard let suffix = Int(endStr), suffix > 0 else { return nil }
            let start = max(0, totalLength - suffix)
            return start..<totalLength
        }

        guard let start = Int(startStr), start >= 0, start < totalLength else { return nil }
        if endStr.isEmpty {
            return start..<totalLength
        }
        guard let end = Int(endStr), end >= start else { return nil }
        // Clamp before adding 1 so `end == Int.max` cannot overflow.
        let clampedEnd = min(end, totalLength - 1)
        return start..<(clampedEnd + 1)
    }
}
