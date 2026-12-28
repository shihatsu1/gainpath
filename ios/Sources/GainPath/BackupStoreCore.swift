import Foundation

/// Pure-Foundation automatic backup store core (no UIKit/WebKit).
/// Manages files strictly under the provided directory (in production: `Documents/Automatic Backups`).
/// Only touches regular, non-symlink files matching exact automatic name patterns.
actor BackupStoreCore {
    struct RecoveryOption: Sendable, Equatable {
        let json: String
        let workouts: Int
        let date: String
        let fileName: String
    }

    struct RecoveryPayload: Sendable, Equatable {
        let json: String
        let workouts: Int
        let date: String
        let fileName: String
        let larger: RecoveryOption?

        init(
            json: String,
            workouts: Int,
            date: String,
            fileName: String,
            larger: RecoveryOption? = nil
        ) {
            self.json = json
            self.workouts = workouts
            self.date = date
            self.fileName = fileName
            self.larger = larger
        }
    }

    struct EraseResult: Sendable, Equatable {
        let ok: Bool
        let error: String?
    }

    static let latestName = "gainpath-latest.json"
    static let erasedMarkerName = ".gainpath-erased-at"
    static let maxDailyBackups = 14
    static let maxKeptBackups = 5

    private let baseDirectory: URL
    private let now: @Sendable () -> Date
    private var generation: UInt64 = 0

    private static let dailyRegex = try! NSRegularExpression(
        pattern: #"^gainpath-(\d{4}-\d{2}-\d{2})\.json$"#
    )
    private static let keptRegex = try! NSRegularExpression(
        pattern: #"^gainpath-kept-(\d{8}T\d{6}(?:\.\d{3})?Z)-(\d+)(?:-\d+)?\.json$"#
    )

    init(baseDirectory: URL, now: @escaping @Sendable () -> Date = { Date() }) {
        self.baseDirectory = baseDirectory
        self.now = now
    }

    func currentGeneration() -> UInt64 {
        generation
    }

    func advanceGeneration() -> UInt64 {
        generation &+= 1
        return generation
    }

    /// Saves a validated backup JSON payload if `expectedGeneration` still matches the store generation.
    /// Before overwriting `gainpath-latest.json` or today's daily snapshot:
    /// - During normal saves (`keepPrevious == false`), preserves an existing file as a protected
    ///   `gainpath-kept-...` copy when it contains strictly more workouts than the new payload.
    /// - During launch mismatch saves (`keepPrevious == true`), preserves an existing file whenever
    ///   its content differs from the new payload (ignoring `"exported"`), regardless of workout count.
    /// If writing a protected copy fails, nothing is replaced and `false` is returned.
    func save(json: String, expectedGeneration: UInt64? = nil, keepPrevious: Bool = false) -> Bool {
        if let expectedGeneration, expectedGeneration != generation {
            return false
        }

        guard let data = json.data(using: .utf8),
              let newCount = Self.validateBackupData(data) else {
            return false
        }

        do {
            try ensureDirectory()
            let fm = FileManager.default
            let currentDate = now()
            let latestURL = baseDirectory.appendingPathComponent(Self.latestName)
            let dayName = "gainpath-\(Self.dayString(from: currentDate)).json"
            let dayURL = baseDirectory.appendingPathComponent(dayName)
            let newCanon = Self.canonicalContentData(data)

            var preservedData: [Data] = []
            var preservedCanon: Set<Data> = []
            var protectedNames: Set<String> = []
            for targetURL in [latestURL, dayURL] {
                guard Self.isManagedRegularFile(targetURL, fm: fm),
                      let existingData = try? Data(contentsOf: targetURL),
                      let existingCount = Self.validateBackupData(existingData) else {
                    continue
                }
                let existingCanon = Self.canonicalContentData(existingData)
                let shouldKeep: Bool
                if keepPrevious {
                    if let newCanon, let existingCanon {
                        shouldKeep = existingCanon != newCanon
                    } else {
                        shouldKeep = existingData != data
                    }
                } else {
                    shouldKeep = existingCount > newCount
                }
                guard shouldKeep else {
                    continue
                }
                if let existingCanon, preservedCanon.contains(existingCanon) {
                    continue
                }
                if preservedData.contains(existingData) {
                    continue
                }
                let keptURL = try writeProtectedCopy(existingData, workoutCount: existingCount, date: currentDate, fm: fm)
                protectedNames.insert(keptURL.lastPathComponent)
                preservedData.append(existingData)
                if let existingCanon {
                    preservedCanon.insert(existingCanon)
                }
            }

            // Re-check generation right before replacing managed files.
            if let expectedGeneration, expectedGeneration != generation {
                return false
            }

            try writeProtectedFile(data, to: latestURL)
            try writeProtectedFile(data, to: dayURL)

            pruneDailyBackups(fm: fm)
            pruneKeptBackups(fm: fm, protectedNames: protectedNames)
            return true
        } catch {
            return false
        }
    }

    /// Reads `gainpath-latest.json` if it is a managed regular file, valid JSON backup,
    /// and not older than an unfinished erase marker.
    func readLatest() -> String? {
        retryPendingEraseIfNeeded()

        let fm = FileManager.default
        let erasedAt = readErasedMarkerDate(fm: fm)
        let latestURL = baseDirectory.appendingPathComponent(Self.latestName)
        guard Self.isManagedRegularFile(latestURL, fm: fm),
              let data = try? Data(contentsOf: latestURL),
              Self.validateBackupData(data) != nil,
              let json = String(data: data, encoding: .utf8) else {
            return nil
        }
        if let erasedAt {
            let fileDate = Self.fileModificationDate(latestURL, fm: fm) ?? .distantPast
            let exportedDate = Self.parseExportedDate(data) ?? fileDate
            if fileDate <= erasedAt && exportedDate <= erasedAt {
                return nil
            }
        }
        return json
    }

    /// Scans `latest`, daily snapshots, and protected kept copies.
    /// Skips unreadable/invalid files, empty backups, and anything older than an unfinished erase marker.
    /// Returns the NEWEST readable non-empty backup by default.
    /// If another readable non-empty backup has strictly more workouts, returns it in `larger` so the user decides.
    func readRecovery() -> RecoveryPayload? {
        retryPendingEraseIfNeeded()

        let fm = FileManager.default
        let erasedAt = readErasedMarkerDate(fm: fm)
        guard let items = listManagedFiles(fm: fm) else { return nil }

        struct Candidate {
            let json: String
            let workouts: Int
            let sortDate: Date
            let dateString: String
            let fileName: String
        }

        var newest: Candidate?
        var largest: Candidate?
        for url in items {
            let name = url.lastPathComponent
            guard Self.isBackupFileName(name) else { continue }
            guard let data = try? Data(contentsOf: url),
                  let count = Self.validateBackupData(data),
                  let json = String(data: data, encoding: .utf8) else {
                continue
            }
            if count <= 0 && !Self.isSetupBackupData(data) {
                continue
            }

            let fileDate = Self.fileModificationDate(url, fm: fm)
            let exportedDate = Self.parseExportedDate(data)
            let candidateDate = exportedDate ?? fileDate ?? .distantPast

            if let erasedAt {
                let effectiveFileDate = fileDate ?? .distantPast
                if effectiveFileDate <= erasedAt && candidateDate <= erasedAt {
                    continue
                }
            }

            let displayDate = Self.displayDateString(from: candidateDate)
            let candidate = Candidate(
                json: json,
                workouts: count,
                sortDate: candidateDate,
                dateString: displayDate,
                fileName: name
            )

            if let currentNewest = newest {
                let isNewer = candidate.sortDate > currentNewest.sortDate
                let isTieBetter = candidate.sortDate == currentNewest.sortDate && (
                    candidate.workouts > currentNewest.workouts ||
                    (candidate.workouts == currentNewest.workouts && candidate.fileName == Self.latestName && currentNewest.fileName != Self.latestName)
                )
                if isNewer || isTieBetter {
                    newest = candidate
                }
            } else {
                newest = candidate
            }

            if let currentLargest = largest {
                if candidate.workouts > currentLargest.workouts ||
                    (candidate.workouts == currentLargest.workouts && candidate.sortDate > currentLargest.sortDate) {
                    largest = candidate
                }
            } else {
                largest = candidate
            }
        }

        guard let newest else { return nil }
        let largerOption: RecoveryOption?
        if let largest, largest.workouts > newest.workouts {
            largerOption = RecoveryOption(
                json: largest.json,
                workouts: largest.workouts,
                date: largest.dateString,
                fileName: largest.fileName
            )
        } else {
            largerOption = nil
        }

        return RecoveryPayload(
            json: newest.json,
            workouts: newest.workouts,
            date: newest.dateString,
            fileName: newest.fileName,
            larger: largerOption
        )
    }

    /// Advances the store generation and removes all managed automatic backup files.
    /// If any deletion fails, writes the `.gainpath-erased-at` marker so `readRecovery()`
    /// ignores everything older than the reset and the next launch retries deletion.
    func eraseAll(minGeneration: UInt64 = 0) -> EraseResult {
        let next = generation &+ 1
        generation = max(next, minGeneration)
        let fm = FileManager.default
        let markerURL = baseDirectory.appendingPathComponent(Self.erasedMarkerName)

        guard fm.fileExists(atPath: baseDirectory.path) else {
            return EraseResult(ok: true, error: nil)
        }

        guard let items = listManagedFiles(fm: fm) else {
            writeErasedMarker(now(), to: markerURL)
            return EraseResult(ok: false, error: "Could not list automatic backups")
        }

        var firstError: String?
        for url in items where Self.isBackupFileName(url.lastPathComponent) {
            do {
                try fm.removeItem(at: url)
            } catch {
                if firstError == nil {
                    firstError = error.localizedDescription
                }
            }
        }

        if let firstError {
            writeErasedMarker(now(), to: markerURL)
            return EraseResult(ok: false, error: firstError)
        }

        // Remove any leftover marker cleanly once all deletions succeeded.
        if Self.isManagedRegularFile(markerURL, fm: fm) {
            try? fm.removeItem(at: markerURL)
        }
        return EraseResult(ok: true, error: nil)
    }

    /// Retries deleting any automatic backup files left over from a failed erase.
    /// Removes the marker once no older managed files remain.
    func retryPendingEraseIfNeeded() {
        let fm = FileManager.default
        let markerURL = baseDirectory.appendingPathComponent(Self.erasedMarkerName)
        guard let erasedAt = readErasedMarkerDate(fm: fm) else {
            if Self.isManagedRegularFile(markerURL, fm: fm) {
                try? fm.removeItem(at: markerURL)
            }
            return
        }

        guard let items = listManagedFiles(fm: fm) else { return }
        var remainingOld = false

        for url in items where Self.isBackupFileName(url.lastPathComponent) {
            let fileDate = Self.fileModificationDate(url, fm: fm) ?? .distantPast
            if fileDate <= erasedAt {
                do {
                    try fm.removeItem(at: url)
                } catch {
                    remainingOld = true
                }
            }
        }

        if !remainingOld {
            try? fm.removeItem(at: markerURL)
        }
    }

    // MARK: - Name matching & file hygiene (B7)

    static func isDailyFileName(_ name: String) -> Bool {
        let range = NSRange(name.startIndex..<name.endIndex, in: name)
        return dailyRegex.firstMatch(in: name, options: [], range: range) != nil
    }

    static func isKeptFileName(_ name: String) -> Bool {
        let range = NSRange(name.startIndex..<name.endIndex, in: name)
        return keptRegex.firstMatch(in: name, options: [], range: range) != nil
    }

    static func isBackupFileName(_ name: String) -> Bool {
        name == latestName || isDailyFileName(name) || isKeptFileName(name)
    }

    private static func isManagedRegularFile(_ url: URL, fm: FileManager) -> Bool {
        guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]) else {
            return false
        }
        return values.isRegularFile == true && values.isSymbolicLink != true
    }

    private func listManagedFiles(fm: FileManager) -> [URL]? {
        guard let urls = try? fm.contentsOfDirectory(
            at: baseDirectory,
            includingPropertiesForKeys: [.isRegularFileKey, .isSymbolicLinkKey, .contentModificationDateKey],
            options: []
        ) else {
            return nil
        }
        return urls.filter { url in
            let name = url.lastPathComponent
            guard Self.isBackupFileName(name) || name == Self.erasedMarkerName else { return false }
            return Self.isManagedRegularFile(url, fm: fm)
        }
    }

    private func ensureDirectory() throws {
        let fm = FileManager.default
        if !fm.fileExists(atPath: baseDirectory.path) {
            try fm.createDirectory(at: baseDirectory, withIntermediateDirectories: true)
        }
        #if os(iOS)
        try? fm.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
            ofItemAtPath: baseDirectory.path
        )
        #endif
    }

    private func writeProtectedFile(_ data: Data, to url: URL) throws {
        try data.write(to: url, options: [.atomic])
        #if os(iOS)
        try? FileManager.default.setAttributes(
            [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
            ofItemAtPath: url.path
        )
        #endif
    }

    private func writeProtectedCopy(_ data: Data, workoutCount: Int, date: Date, fm: FileManager) throws -> URL {
        let stamp = Self.utcTimestampString(from: date)
        let dataCanon = Self.canonicalContentData(data)
        var target = baseDirectory.appendingPathComponent("gainpath-kept-\(stamp)-\(workoutCount).json")
        var seq = 1
        while fm.fileExists(atPath: target.path) {
            if let existing = try? Data(contentsOf: target) {
                if existing == data {
                    return target
                }
                if let dataCanon, let existingCanon = Self.canonicalContentData(existing), existingCanon == dataCanon {
                    return target
                }
            }
            target = baseDirectory.appendingPathComponent("gainpath-kept-\(stamp)-\(workoutCount)-\(seq).json")
            seq += 1
        }
        try writeProtectedFile(data, to: target)
        return target
    }

    // MARK: - Pruning

    private func pruneDailyBackups(fm: FileManager) {
        guard let items = listManagedFiles(fm: fm) else { return }
        let daily = items
            .filter { Self.isDailyFileName($0.lastPathComponent) }
            .sorted { $0.lastPathComponent > $1.lastPathComponent }

        if daily.count > Self.maxDailyBackups {
            for url in daily.dropFirst(Self.maxDailyBackups) {
                try? fm.removeItem(at: url)
            }
        }
    }

    /// Keeps the newest 5 protected copies, any copy protected in the current save,
    /// AND always keeps the one with the most workouts.
    private func pruneKeptBackups(fm: FileManager, protectedNames: Set<String> = []) {
        guard let items = listManagedFiles(fm: fm) else { return }
        struct KeptEntry {
            let url: URL
            let stamp: String
            let workouts: Int
            let modDate: Date
        }

        let entries: [KeptEntry] = items.compactMap { url in
            let name = url.lastPathComponent
            guard let parsed = Self.parseKeptFileName(name) else { return nil }
            let modDate = Self.fileModificationDate(url, fm: fm) ?? .distantPast
            return KeptEntry(url: url, stamp: parsed.stamp, workouts: parsed.workouts, modDate: modDate)
        }

        guard entries.count > Self.maxKeptBackups else { return }

        let byNewest = entries.sorted {
            if $0.stamp != $1.stamp { return $0.stamp > $1.stamp }
            if $0.modDate != $1.modDate { return $0.modDate > $1.modDate }
            return $0.url.lastPathComponent > $1.url.lastPathComponent
        }

        var keep = Set(byNewest.prefix(Self.maxKeptBackups).map { $0.url.lastPathComponent })
        keep.formUnion(protectedNames)

        if let maxEntry = entries.max(by: { a, b in
            if a.workouts != b.workouts { return a.workouts < b.workouts }
            if a.stamp != b.stamp { return a.stamp < b.stamp }
            return a.modDate < b.modDate
        }) {
            keep.insert(maxEntry.url.lastPathComponent)
        }

        for entry in entries where !keep.contains(entry.url.lastPathComponent) {
            try? fm.removeItem(at: entry.url)
        }
    }

    // MARK: - Erase marker helpers

    private func writeErasedMarker(_ date: Date, to url: URL) {
        let iso = Self.makeISOFormatter(fractional: true).string(from: date)
        guard let data = iso.data(using: .utf8) else { return }
        try? ensureDirectory()
        try? writeProtectedFile(data, to: url)
    }

    private func readErasedMarkerDate(fm: FileManager) -> Date? {
        let markerURL = baseDirectory.appendingPathComponent(Self.erasedMarkerName)
        guard Self.isManagedRegularFile(markerURL, fm: fm),
              let data = try? Data(contentsOf: markerURL),
              let text = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) else {
            return nil
        }
        return Self.parseISODate(text)
    }

    // MARK: - Parsing helpers

    static func canonicalContentData(_ data: Data) -> Data? {
        guard var obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return nil
        }
        obj.removeValue(forKey: "exported")
        return try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
    }

    static func validateBackupData(_ data: Data) -> Int? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              obj["cfg"] is [String: Any] else {
            return nil
        }
        if let history = obj["history"] as? [Any] {
            return history.count
        }
        return 0
    }

    private static func isSetupBackupData(_ data: Data) -> Bool {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let cfg = obj["cfg"] as? [String: Any] else {
            return false
        }
        return (cfg["setup"] as? Bool) == true
    }

    private static func parseKeptFileName(_ name: String) -> (stamp: String, workouts: Int)? {
        let range = NSRange(name.startIndex..<name.endIndex, in: name)
        guard let match = keptRegex.firstMatch(in: name, options: [], range: range),
              let stampRange = Range(match.range(at: 1), in: name),
              let countRange = Range(match.range(at: 2), in: name),
              let count = Int(name[countRange]) else {
            return nil
        }
        return (String(name[stampRange]), count)
    }

    private static func parseExportedDate(_ data: Data) -> Date? {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let exported = obj["exported"] as? String else {
            return nil
        }
        return parseISODate(exported)
    }

    private static func parseISODate(_ text: String) -> Date? {
        makeISOFormatter(fractional: true).date(from: text)
            ?? makeISOFormatter(fractional: false).date(from: text)
    }

    private static func fileModificationDate(_ url: URL, fm: FileManager) -> Date? {
        if let values = try? url.resourceValues(forKeys: [.contentModificationDateKey]),
           let date = values.contentModificationDate {
            return date
        }
        let attrs = try? fm.attributesOfItem(atPath: url.path)
        return attrs?[.modificationDate] as? Date
    }

    private static func makeISOFormatter(fractional: Bool) -> ISO8601DateFormatter {
        let f = ISO8601DateFormatter()
        f.formatOptions = fractional
            ? [.withInternetDateTime, .withFractionalSeconds]
            : [.withInternetDateTime]
        return f
    }

    private static func dayString(from date: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone.current
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }

    private static func utcTimestampString(from date: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        return f.string(from: date)
    }

    private static func displayDateString(from date: Date) -> String {
        guard date != .distantPast else { return "" }
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone.current
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }
}
