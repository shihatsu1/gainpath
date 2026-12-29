import Foundation

// Compiled into both apps: here for the iPhone (xtool builds only this folder), and listed in
// the Xcode project for the watch.
/// Small ring log (`link-log.txt`, last 300 lines) for watch <-> iPhone transport diagnostics.
/// Never logs weights, exercise names, heart rate, or health data; errors never fail a command.
public actor WatchLinkLog {
    public static let fileName = "link-log.txt"
    public static let maxLines = 300

    private let baseDirectory: URL
    private let fileURL: URL
    private let now: @Sendable () -> Date
    private var lines: [String] = []
    private var loaded = false

    public init(baseDirectory: URL, now: @escaping @Sendable () -> Date = { Date() }) {
        self.baseDirectory = baseDirectory
        self.fileURL = baseDirectory.appendingPathComponent(Self.fileName, isDirectory: false)
        self.now = now
    }

    public func record(_ event: String, details: String = "") {
        loadIfNeeded()
        let ms = Int64(now().timeIntervalSince1970 * 1000.0)
        let entry = details.isEmpty ? "\(ms) \(event)" : "\(ms) \(event) \(details)"
        lines.append(entry)
        if lines.count > Self.maxLines {
            lines.removeFirst(lines.count - Self.maxLines)
        }
        persist()
    }

    public func readLines() -> [String] {
        loadIfNeeded()
        return lines
    }

    public func erase() {
        loaded = true
        lines = []
        try? FileManager.default.removeItem(at: fileURL)
    }

    private func loadIfNeeded() {
        guard !loaded else { return }
        loaded = true
        guard let text = try? String(contentsOf: fileURL, encoding: .utf8) else {
            lines = []
            return
        }
        let split = text.split(separator: "\n", omittingEmptySubsequences: true).map(String.init)
        lines = split.count > Self.maxLines ? Array(split.suffix(Self.maxLines)) : split
    }

    private func persist() {
        let fm = FileManager.default
        do {
            try fm.createDirectory(at: baseDirectory, withIntermediateDirectories: true)
            let body = lines.joined(separator: "\n") + "\n"
            try Data(body.utf8).write(to: fileURL, options: [.atomic])
            #if os(watchOS) || os(iOS)
            try? fm.setAttributes(
                [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                ofItemAtPath: fileURL.path
            )
            #endif
        } catch {
            // Diagnostics must never block or fail a command.
        }
    }
}
