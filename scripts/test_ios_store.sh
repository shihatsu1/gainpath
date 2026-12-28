#!/usr/bin/env bash
set -euo pipefail

# Compiles the pure-Foundation backup store & byte-range parser for macOS
# and runs unit tests in a temporary directory.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gainpath-ios-store-test.XXXXXX")"
trap 'rm -rf "$TMP_DIR"' EXIT

cat > "$TMP_DIR/main.swift" <<'EOF'
import Foundation

func fail(_ msg: String) -> Never {
    fputs("FAIL: \(msg)\n", stderr)
    exit(1)
}

func expect(_ cond: Bool, _ msg: String) {
    if !cond { fail(msg) }
}

func makeBackupJSON(workouts: Int, exported: String, label: String = "Alex") -> String {
    let history = (0..<workouts).map { i -> [String: Any] in
        [
            "day": "push",
            "dayName": "Push",
            "date": "Dec 20, 2026",
            "dk": "2026-12-20",
            "mk": "2026-12",
            "cid": 1797724800000 + i,
            "exercises": [["name": "Bench press", "sets": [["w": 60, "r": 10, "done": true, "t": "x"]]]]
        ]
    }
    let obj: [String: Any] = [
        "cfg": ["name": label, "setup": true, "unit": "kg"],
        "history": history,
        "prs": [:],
        "mw": [:],
        "bw": [],
        "exported": exported,
        "version": "2.0"
    ]
    let data = try! JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])
    return String(data: data, encoding: .utf8)!
}

final class Clock: @unchecked Sendable {
    private let lock = NSLock()
    private var current: Date
    init(_ date: Date) { self.current = date }
    func now() -> Date { lock.lock(); defer { lock.unlock() }; return current }
    func advance(seconds: TimeInterval) { lock.lock(); defer { lock.unlock() }; current = current.addingTimeInterval(seconds) }
}

func iso(_ y: Int, _ m: Int, _ d: Int, _ h: Int = 12, _ min: Int = 0, _ s: Int = 0) -> (Date, String) {
    var comps = DateComponents()
    comps.calendar = Calendar(identifier: .gregorian)
    comps.timeZone = TimeZone(secondsFromGMT: 0)
    comps.year = y; comps.month = m; comps.day = d
    comps.hour = h; comps.minute = min; comps.second = s
    let date = comps.date!
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return (date, f.string(from: date))
}

@main
struct Runner {
    static func main() async {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent("gp-store-\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: root) }

        // E. ByteRange overflow and boundary tests
        do {
            expect(ByteRange.parse("bytes=0-4", totalLength: 10) == 0..<5, "basic range")
            expect(ByteRange.parse("bytes=5-", totalLength: 10) == 5..<10, "open-ended range")
            expect(ByteRange.parse("bytes=-3", totalLength: 10) == 7..<10, "suffix range")
            expect(ByteRange.parse("bytes=0-\(Int.max)", totalLength: 10) == 0..<10, "Int.max must not overflow")
            expect(ByteRange.parse("bytes=2-\(Int.max)", totalLength: 10) == 2..<10, "offset Int.max must not overflow")
            expect(ByteRange.parse("bytes=10-12", totalLength: 10) == nil, "start past end")
            expect(ByteRange.parse("bytes=0-0", totalLength: 0) == nil, "zero total length")
            expect(ByteRange.parse("bytes=5-2", totalLength: 10) == nil, "end < start")
            expect(ByteRange.parse("items=0-2", totalLength: 10) == nil, "non-bytes unit")
            print("PASS: E ByteRange")
        }

        // B1. Protected copy before smaller overwrite; keep newest 5 AND max workouts
        do {
            let dir = root.appendingPathComponent("b1", isDirectory: true)
            let (t0, s0) = iso(2026, 12, 1, 10, 0, 0)
            let clock = Clock(t0)
            let store = BackupStoreCore(baseDirectory: dir, now: { clock.now() })

            // Save 10 workouts (will become max kept copy)
            expect(await store.save(json: makeBackupJSON(workouts: 10, exported: s0)), "save 10")
            clock.advance(seconds: 60)
            // Overwrite with 9 -> creates kept-10
            expect(await store.save(json: makeBackupJSON(workouts: 9, exported: iso(2026, 12, 1, 10, 1, 0).1)), "save 9")

            // Create 6 more kept copies with smaller counts (8->7, 7->6, 6->5, 5->4, 4->3, 3->2)
            for count in [8, 7, 6, 5, 4, 3, 2] {
                clock.advance(seconds: 60)
                let stamp = ISO8601DateFormatter().string(from: clock.now())
                expect(await store.save(json: makeBackupJSON(workouts: count, exported: stamp)), "save \(count)")
            }

            let files = (try! fm.contentsOfDirectory(atPath: dir.path)).filter { BackupStoreCore.isKeptFileName($0) }
            // Must keep newest 5 + the 10-workout max = 6 files total
            expect(files.count == 6, "expected 6 kept files (5 newest + max), got \(files.count): \(files)")
            expect(files.contains(where: { $0.contains("-10.json") }), "max workout kept copy (10) must be preserved")
            print("PASS: B1 protected copies + prune")
        }

        // B2. Recovery picks NEWEST readable non-empty backup by default; exposes larger backup as second option; skips unreadable & empty
        do {
            let dir = root.appendingPathComponent("b2", isDirectory: true)
            try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
            let (t1, s1) = iso(2026, 12, 10, 10, 0, 0)
            let (_, s2) = iso(2026, 12, 11, 10, 0, 0)
            let (_, s3) = iso(2026, 12, 12, 10, 0, 0)
            let (_, s4) = iso(2026, 12, 13, 10, 0, 0)

            // Unreadable latest
            try! "{corrupt".data(using: .utf8)!.write(to: dir.appendingPathComponent("gainpath-latest.json"))
            // Older daily with 100 workouts (e.g. before user deleted 10 duplicates)
            try! makeBackupJSON(workouts: 100, exported: s1, label: "OldLarger").data(using: .utf8)!
                .write(to: dir.appendingPathComponent("gainpath-2026-12-10.json"))
            // Kept with 90 workouts
            try! makeBackupJSON(workouts: 90, exported: s2, label: "OlderKept").data(using: .utf8)!
                .write(to: dir.appendingPathComponent("gainpath-kept-20261211T100000Z-90.json"))
            // Newer daily with 93 workouts (should be default recovery choice!)
            try! makeBackupJSON(workouts: 93, exported: s3, label: "NewerCurrent").data(using: .utf8)!
                .write(to: dir.appendingPathComponent("gainpath-2026-12-12.json"))
            // Even newer empty backup (setup: false, 0 workouts) must be skipped
            let emptyObj: [String: Any] = ["cfg": ["setup": false, "unit": "kg"], "history": [], "exported": s4]
            try! JSONSerialization.data(withJSONObject: emptyObj)
                .write(to: dir.appendingPathComponent("gainpath-2026-12-13.json"))

            let store = BackupStoreCore(baseDirectory: dir, now: { t1 })
            let rec = await store.readRecovery()
            expect(rec != nil, "expected recovery payload")
            expect(rec!.workouts == 93, "expected newest non-empty backup (93 workouts), got \(rec!.workouts)")
            expect(rec!.fileName == "gainpath-2026-12-12.json", "expected newest file, got \(rec!.fileName)")
            expect(rec!.date == "2026-12-12", "expected date 2026-12-12, got \(rec!.date)")
            expect(rec!.larger != nil, "expected larger second option for 100-workout backup")
            expect(rec!.larger!.workouts == 100, "expected larger option to have 100 workouts, got \(rec!.larger!.workouts)")
            expect(rec!.larger!.date == "2026-12-10", "expected larger option date 2026-12-10, got \(rec!.larger!.date)")
            expect(await store.readLatest() == nil, "corrupt latest must return nil from readLatest()")
            print("PASS: B2 recovery newest-first + larger option + skip unreadable/empty")
        }

        // B2b. When newest already has the most workouts, larger option is nil; readLatest returns valid latest
        do {
            let dir = root.appendingPathComponent("b2b", isDirectory: true)
            let (t1, s1) = iso(2026, 12, 10, 10, 0, 0)
            let (_, s2) = iso(2026, 12, 12, 10, 0, 0)
            let clock = Clock(t1)
            let store = BackupStoreCore(baseDirectory: dir, now: { clock.now() })
            expect(await store.save(json: makeBackupJSON(workouts: 5, exported: s1)), "save 5")
            clock.advance(seconds: 120)
            expect(await store.save(json: makeBackupJSON(workouts: 8, exported: s2)), "save 8")
            let rec = await store.readRecovery()
            expect(rec != nil && rec!.workouts == 8, "expected newest 8-workout backup")
            expect(rec!.larger == nil, "expected no larger option when newest is already largest")
            let latest = await store.readLatest()
            expect(latest != nil && latest!.contains(s2), "readLatest should return newest saved backup")
            print("PASS: B2b no larger option when newest is largest + readLatest")
        }

        // B6. Generation counter blocks stale saves; erased marker hides older backups; retry cleans marker
        do {
            let dir = root.appendingPathComponent("b6", isDirectory: true)
            let (t0, s0) = iso(2026, 12, 20, 10, 0, 0)
            let clock = Clock(t0)
            let store = BackupStoreCore(baseDirectory: dir, now: { clock.now() })

            let genBefore = await store.currentGeneration()
            expect(await store.save(json: makeBackupJSON(workouts: 4, exported: s0), expectedGeneration: genBefore), "initial save")

            let erased = await store.eraseAll()
            expect(erased.ok, "eraseAll should succeed")
            expect(!fm.fileExists(atPath: dir.appendingPathComponent("gainpath-latest.json").path), "latest removed")

            // Stale save started before erase must fail and NOT recreate files.
            expect(!(await store.save(json: makeBackupJSON(workouts: 4, exported: s0), expectedGeneration: genBefore)), "stale save must be rejected")
            expect(!fm.fileExists(atPath: dir.appendingPathComponent("gainpath-latest.json").path), "stale save must not write latest")

            // Simulate leftover file + erased marker (from a failed erase)
            let oldFile = dir.appendingPathComponent("gainpath-latest.json")
            try! makeBackupJSON(workouts: 7, exported: s0).data(using: .utf8)!.write(to: oldFile)
            try! fm.setAttributes([.modificationDate: t0], ofItemAtPath: oldFile.path)
            let markerDate = t0.addingTimeInterval(10)
            let markerStr = ISO8601DateFormatter().string(from: markerDate)
            try! markerStr.data(using: .utf8)!.write(to: dir.appendingPathComponent(BackupStoreCore.erasedMarkerName))

            // readRecovery() retries deletion, ignores older file, and removes marker cleanly.
            let afterMarker = await store.readRecovery()
            expect(afterMarker == nil, "readRecovery must ignore files older than erase marker")
            expect(!fm.fileExists(atPath: oldFile.path), "retryPendingErase should delete older file")
            expect(!fm.fileExists(atPath: dir.appendingPathComponent(BackupStoreCore.erasedMarkerName).path), "marker should be cleaned up")
            print("PASS: B6 generation counter + erase marker retry")
        }

        // B7. Ignore folders, symlinks, and user exports
        do {
            let dir = root.appendingPathComponent("b7", isDirectory: true)
            try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
            let (t0, s0) = iso(2026, 12, 22, 10, 0, 0)
            let store = BackupStoreCore(baseDirectory: dir, now: { t0 })

            // Folder with backup-like name
            let fakeFolder = dir.appendingPathComponent("gainpath-2026-12-22.json", isDirectory: true)
            try! fm.createDirectory(at: fakeFolder, withIntermediateDirectories: true)

            // User's own export
            let userExport = dir.appendingPathComponent("my-gainpath-export.json")
            try! makeBackupJSON(workouts: 99, exported: s0).data(using: .utf8)!.write(to: userExport)

            // Symlink with automatic name pointing outside
            let outside = root.appendingPathComponent("outside.json")
            try! makeBackupJSON(workouts: 50, exported: s0).data(using: .utf8)!.write(to: outside)
            let symlink = dir.appendingPathComponent("gainpath-latest.json")
            try! fm.createSymbolicLink(at: symlink, withDestinationURL: outside)

            expect(await store.readRecovery() == nil, "must ignore folder, symlink, and user export")

            let erased = await store.eraseAll()
            expect(erased.ok, "eraseAll with unmanaged entries should succeed")
            expect(fm.fileExists(atPath: fakeFolder.path), "folder must not be deleted")
            expect(fm.fileExists(atPath: userExport.path), "user export must not be deleted")
            expect(fm.fileExists(atPath: outside.path), "symlink target must not be deleted")
            expect((try? fm.destinationOfSymbolicLink(atPath: symlink.path)) != nil, "symlink itself must not be deleted")
            print("PASS: B7 exact names, regular files only")
        }

        // B8. keepPrevious: preserves differing latest & daily even with equal workout counts;
        // ignores "exported" timestamp; prevents filename collisions; normal save keeps count rule;
        // pruning keeps copies made in the same save AND max workouts; failed protected copy aborts save.
        do {
            let dir = root.appendingPathComponent("b8", isDirectory: true)
            let (t0, s0) = iso(2026, 12, 25, 10, 0, 0)
            let (_, s1) = iso(2026, 12, 25, 10, 5, 0)
            let (_, s2) = iso(2026, 12, 25, 10, 10, 0)
            let store = BackupStoreCore(baseDirectory: dir, now: { t0 })
            try! fm.createDirectory(at: dir, withIntermediateDirectories: true)

            // Seed latest with label "LatestOld" (3 workouts) and today's daily with "DailyOld" (3 workouts)
            let latestOld = makeBackupJSON(workouts: 3, exported: s0, label: "LatestOld")
            let dailyOld = makeBackupJSON(workouts: 3, exported: s0, label: "DailyOld")
            let dayName = { () -> String in
                let f = DateFormatter()
                f.calendar = Calendar(identifier: .gregorian)
                f.locale = Locale(identifier: "en_US_POSIX")
                f.timeZone = TimeZone.current
                f.dateFormat = "yyyy-MM-dd"
                return "gainpath-\(f.string(from: t0)).json"
            }()
            try! latestOld.data(using: .utf8)!.write(to: dir.appendingPathComponent("gainpath-latest.json"))
            try! dailyOld.data(using: .utf8)!.write(to: dir.appendingPathComponent(dayName))

            // 1) Normal save (keepPrevious: false) with equal workout count creates NO kept copy
            let newSameCount = makeBackupJSON(workouts: 3, exported: s1, label: "NewNormal")
            expect(await store.save(json: newSameCount, keepPrevious: false), "normal equal-count save")
            let afterNormal = (try! fm.contentsOfDirectory(atPath: dir.path)).filter { BackupStoreCore.isKeptFileName($0) }
            expect(afterNormal.isEmpty, "normal equal-count save must not create kept copies, got \(afterNormal)")

            // Re-seed distinct latest & daily for keepPrevious test
            try! latestOld.data(using: .utf8)!.write(to: dir.appendingPathComponent("gainpath-latest.json"))
            try! dailyOld.data(using: .utf8)!.write(to: dir.appendingPathComponent(dayName))

            // 2) keepPrevious: true with equal workout count keeps BOTH distinct latest & daily without collision
            let newLaunch = makeBackupJSON(workouts: 3, exported: s1, label: "NewLaunch")
            expect(await store.save(json: newLaunch, keepPrevious: true), "launch keepPrevious save")
            let keptAfterLaunch = (try! fm.contentsOfDirectory(atPath: dir.path)).filter { BackupStoreCore.isKeptFileName($0) }
            expect(keptAfterLaunch.count == 2, "expected 2 kept copies (distinct latest & daily), got \(keptAfterLaunch.count): \(keptAfterLaunch)")
            let keptLabels = Set(keptAfterLaunch.compactMap { name -> String? in
                guard let d = try? Data(contentsOf: dir.appendingPathComponent(name)),
                      let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                      let cfg = obj["cfg"] as? [String: Any] else { return nil }
                return cfg["name"] as? String
            })
            expect(keptLabels == Set(["LatestOld", "DailyOld"]), "both distinct files must be preserved without overwrite, got \(keptLabels)")

            // 3) keepPrevious: true with identical content differing ONLY in "exported" creates NO new kept copy
            let sameContentNewTime = makeBackupJSON(workouts: 3, exported: s2, label: "NewLaunch")
            expect(await store.save(json: sameContentNewTime, keepPrevious: true), "identical-content launch save")
            let keptAfterSame = (try! fm.contentsOfDirectory(atPath: dir.path)).filter { BackupStoreCore.isKeptFileName($0) }
            expect(keptAfterSame.count == 2, "identical content ignoring exported must not create copies, got \(keptAfterSame.count)")

            // 4) Pruning must NOT delete a kept copy made in the same save even when 5 newer-timestamped kept files exist,
            //    NOR the kept copy with the most workouts.
            let maxKeptName = "gainpath-kept-20261101T000000Z-20.json"
            try! makeBackupJSON(workouts: 20, exported: s0, label: "Max20").data(using: .utf8)!
                .write(to: dir.appendingPathComponent(maxKeptName))
            for i in 1...5 {
                let futureName = "gainpath-kept-2027010\(i)T000000Z-2.json"
                try! makeBackupJSON(workouts: 2, exported: s0, label: "Future\(i)").data(using: .utf8)!
                    .write(to: dir.appendingPathComponent(futureName))
            }
            let olderLabel = makeBackupJSON(workouts: 3, exported: s2, label: "JustBeforePrune")
            expect(await store.save(json: olderLabel, keepPrevious: true), "save with future kept copies present")
            let keptAfterPrune = (try! fm.contentsOfDirectory(atPath: dir.path)).filter { BackupStoreCore.isKeptFileName($0) }
            expect(keptAfterPrune.contains(maxKeptName), "pruning must preserve max-workouts kept copy")
            let savedCurrentKept = keptAfterPrune.contains { name in
                guard let d = try? Data(contentsOf: dir.appendingPathComponent(name)),
                      let obj = try? JSONSerialization.jsonObject(with: d) as? [String: Any],
                      let cfg = obj["cfg"] as? [String: Any] else { return false }
                return (cfg["name"] as? String) == "NewLaunch"
            }
            expect(savedCurrentKept, "pruning must not delete the kept copy created in the same save")

            // 5) Failed protected copy write must NOT replace latest/daily and must return false
            if geteuid() != 0 {
                let roDir = root.appendingPathComponent("b8-ro", isDirectory: true)
                try! fm.createDirectory(at: roDir, withIntermediateDirectories: true)
                let orig = makeBackupJSON(workouts: 5, exported: s0, label: "Original")
                let roLatest = roDir.appendingPathComponent("gainpath-latest.json")
                let roDaily = roDir.appendingPathComponent(dayName)
                try! orig.data(using: .utf8)!.write(to: roLatest)
                try! orig.data(using: .utf8)!.write(to: roDaily)
                try! fm.setAttributes([.posixPermissions: 0o555], ofItemAtPath: roDir.path)
                defer { try? fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: roDir.path) }
                let roStore = BackupStoreCore(baseDirectory: roDir, now: { t0 })
                let replacement = makeBackupJSON(workouts: 5, exported: s1, label: "Replacement")
                expect(!(await roStore.save(json: replacement, keepPrevious: true)), "save must return false when protected copy cannot be written")
                let stillLatest = String(data: try! Data(contentsOf: roLatest), encoding: .utf8)!
                let stillDaily = String(data: try! Data(contentsOf: roDaily), encoding: .utf8)!
                expect(stillLatest == orig && stillDaily == orig, "original latest and daily must remain untouched on protected-copy failure")
            }

            print("PASS: B8 keepPrevious, ignore exported, collision-free, prune protection, failed-copy abort")
        }

        print("ALL STORE TESTS PASSED")
    }
}
EOF

mkdir -p "$TMP_DIR/cache"
swiftc -swift-version 6 -parse-as-library \
  -module-cache-path "$TMP_DIR/cache" \
  -o "$TMP_DIR/test_ios_store" \
  "$REPO_ROOT/ios/Sources/GainPath/ByteRange.swift" \
  "$REPO_ROOT/ios/Sources/GainPath/BackupStoreCore.swift" \
  "$TMP_DIR/main.swift"

"$TMP_DIR/test_ios_store"
