#!/usr/bin/env bash
set -euo pipefail

# Compiles the pure-Foundation HealthQueueCore for macOS
# and runs unit tests in a temporary directory.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gainpath-ios-health-queue-test.XXXXXX")"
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

@main
struct Runner {
    static func main() async {
        let fm = FileManager.default
        let root = fm.temporaryDirectory.appendingPathComponent("gp-health-q-\(UUID().uuidString)", isDirectory: true)
        // Own preferences for the test, with saving switched on by the page; never the standard ones.
        let savingSuite = "gainpath.test.health.saving.\(UUID().uuidString)"
        let saving = HealthEnabledSwitch(suiteName: savingSuite)
        saving.setEnabled(true)
        defer { UserDefaults().removePersistentDomain(forName: savingSuite) }
        defer { try? fm.removeItem(at: root) }

        let nowMs: Double = 1_800_000_000_000
        let nowDate = Date(timeIntervalSince1970: nowMs / 1000.0)

        // 1. Persisted on disk before enqueue returns .queued
        do {
            let dir = root.appendingPathComponent("persist", isDirectory: true)
            let q = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: saving)
            let start = nowMs - 3_600_000
            let end = nowMs - 10_000
            let res = await q.enqueue(cid: start, start: start, end: end, nowMs: nowMs)
            expect(res == .queued, "expected .queued, got \(res)")
            let fileURL = dir.appendingPathComponent(HealthQueueCore.fileName)
            expect(fm.fileExists(atPath: fileURL.path), "queue file must exist on disk before reply")
            let raw = try! Data(contentsOf: fileURL)
            let state = try! JSONDecoder().decode(HealthQueueCore.State.self, from: raw)
            expect(state.pending.count == 1 && state.pending[0].cid == start, "persisted pending entry mismatch")
            print("PASS: 1 persisted before ok")
        }

        // 2. Duplicate cid (pending and saved) is a no-op
        do {
            let dir = root.appendingPathComponent("dedup", isDirectory: true)
            let q = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: saving)
            let start = nowMs - 3_600_000
            let end = nowMs - 10_000
            expect(await q.enqueue(cid: start, start: start, end: end, nowMs: nowMs) == .queued, "first enqueue")
            expect(await q.enqueue(cid: start, start: start, end: end, nowMs: nowMs) == .duplicate, "duplicate while pending")
            expect(await q.markSaved(cid: start), "markSaved")
            expect(await q.snapshot().pendingCount == 0, "pending empty after markSaved")
            expect(await q.enqueue(cid: start, start: start, end: end, nowMs: nowMs) == .duplicate, "duplicate after saved")
            print("PASS: 2 duplicate cid")
        }

        // 3. Keeps only last 500 saved cids
        do {
            let dir = root.appendingPathComponent("cap500", isDirectory: true)
            let q = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: saving)
            for i in 1...505 {
                let c = Double(i)
                _ = await q.enqueue(cid: c, start: nowMs - 60_000, end: nowMs - 10_000, nowMs: nowMs)
                expect(await q.markSaved(cid: c), "markSaved \(i)")
            }
            let saved = await q.savedCids()
            expect(saved.count == 500, "expected 500 saved cids, got \(saved.count)")
            expect(!saved.contains(1.0) && !saved.contains(5.0) && saved.contains(6.0) && saved.contains(505.0), "oldest cids must be evicted")
            print("PASS: 3 last 500 saved cids")
        }

        // 4. Validation: >12h rejected with tooLong; future >5m rejected; end<=start rejected; non-finite rejected
        do {
            let dir = root.appendingPathComponent("validate", isDirectory: true)
            let q = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: saving)
            let over12hStart = nowMs - (12 * 3_600_000 + 1_000)
            let resLong = await q.enqueue(cid: over12hStart, start: over12hStart, end: nowMs, nowMs: nowMs)
            expect(resLong == .rejected("tooLong"), "expected tooLong, got \(resLong)")
            expect(await q.snapshot().lastError == "tooLong", "lastError must record tooLong")
            expect(await q.snapshot().pendingCount == 0, "tooLong must not be queued")

            let resFuture = await q.enqueue(cid: 100, start: nowMs, end: nowMs + 6 * 60_000, nowMs: nowMs)
            expect(resFuture == .rejected("future"), "expected future, got \(resFuture)")

            let resOrder = await q.enqueue(cid: 101, start: nowMs, end: nowMs, nowMs: nowMs)
            expect(resOrder == .rejected("invalid"), "expected invalid for end==start, got \(resOrder)")

            let resNaN = await q.enqueue(cid: .nan, start: nowMs - 1000, end: nowMs, nowMs: nowMs)
            expect(resNaN == .rejected("invalid"), "expected invalid for NaN, got \(resNaN)")
            print("PASS: 4 validation")
        }

        // 5. Corrupt file is set aside (renamed), never crashes
        do {
            let dir = root.appendingPathComponent("corrupt", isDirectory: true)
            try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
            let fileURL = dir.appendingPathComponent(HealthQueueCore.fileName)
            try! "{not valid json".data(using: .utf8)!.write(to: fileURL)

            let q = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: saving)
            let snap = await q.snapshot()
            expect(snap.pendingCount == 0 && snap.lastError == nil, "corrupt file should yield empty state")
            let files = try! fm.contentsOfDirectory(atPath: dir.path)
            expect(files.contains(where: { $0.hasPrefix("health-queue.corrupt-") }), "corrupt file must be quarantined: \(files)")
            print("PASS: 5 corrupt file set aside")
        }

        // 6. disable() drops pending but keeps saved cids; eraseAll() clears both and deletes file
        do {
            let dir = root.appendingPathComponent("clear", isDirectory: true)
            let q = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: saving)
            let c1 = nowMs - 7_200_000
            let c2 = nowMs - 3_600_000
            _ = await q.enqueue(cid: c1, start: c1, end: c1 + 1800_000, nowMs: nowMs)
            _ = await q.markSaved(cid: c1)
            _ = await q.enqueue(cid: c2, start: c2, end: c2 + 1800_000, nowMs: nowMs)
            expect(await q.disable(), "disable")
            expect(await q.snapshot().pendingCount == 0, "disable drops pending")
            expect(await q.savedCids() == [c1], "disable keeps saved cids")

            try? Data("x".utf8).write(to: dir.appendingPathComponent("health-queue.corrupt-1.json"))
            let erase = await q.eraseAll()
            expect(erase.ok, "eraseAll ok")
            expect(await q.savedCids().isEmpty, "eraseAll clears saved cids")
            expect(await q.snapshot().pendingCount == 0, "eraseAll clears pending")
            expect(!fm.fileExists(atPath: dir.appendingPathComponent(HealthQueueCore.fileName).path), "eraseAll removes file")
            expect(!fm.fileExists(atPath: dir.appendingPathComponent("health-queue.corrupt-1.json").path), "eraseAll removes set-aside files")

            // Disable while the file can't be rewritten: the folder is gone and a file blocks its place.
            let dir2 = root.appendingPathComponent("stuck", isDirectory: true)
            let s = HealthQueueCore(baseDirectory: dir2, now: { nowDate }, enabledSwitch: saving)
            _ = await s.enqueue(cid: c2, start: c2, end: c2 + 1800_000, nowMs: nowMs)
            try? fm.removeItem(at: dir2)
            try? Data("x".utf8).write(to: dir2)
            expect(await s.disable(), "disable reports success once nothing is left on disk")
            expect(await s.nextPending() == nil, "disable leaves nothing to send when the write fails")
            print("PASS: 6 disable/reset clears")
        }

        // 7. Retry after error keeps the entry on disk
        saving.setEnabled(true) // test 6 turned saving off
        do {
            let dir = root.appendingPathComponent("retry", isDirectory: true)
            let q = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: saving)
            let start = nowMs - 3_600_000
            let end = nowMs - 10_000
            expect(await q.enqueue(cid: start, start: start, end: end, nowMs: nowMs) == .queued, "enqueue")
            expect(await q.setLastError("locked"), "setLastError locked")
            let q2 = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: saving)
            let pending = await q2.nextPending()
            expect(pending?.cid == start, "entry must survive reload after error")
            expect(await q2.snapshot().lastError == "locked", "lastError persisted")
            print("PASS: 7 retry keeps entry")
        }

        // 8. Opt-in gate: native UserDefaults switch (missing = off) gates flush even with surviving enabled queue file
        do {
            let suiteName = "gainpath.test.health.\(UUID().uuidString)"
            defer { UserDefaults().removePersistentDomain(forName: suiteName) }
            let sw = HealthEnabledSwitch(suiteName: suiteName)

            let dir = root.appendingPathComponent("opt-in-gate", isDirectory: true)
            try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
            let survivingEnabledJSON = """
            {"pending":[{"cid":2000,"start":2000,"end":3000}],"savedCids":[],"lastError":null,"enabled":true}
            """.data(using: .utf8)!
            try! survivingEnabledJSON.write(to: dir.appendingPathComponent(HealthQueueCore.fileName))
            let q = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: sw)
            expect(!(await q.isEnabledForFlush()), "missing UserDefaults switch must not flush even if queue file says enabled:true")
            expect(await q.nextPendingIfEnabled() == nil, "nextPendingIfEnabled must return nil when UserDefaults switch is missing")

            // Enqueue while switch is off returns "off" and stores nothing (never enables switch)
            let start = nowMs - 3_600_000
            let end = nowMs - 10_000
            expect(await q.enqueue(cid: start, start: start, end: end, nowMs: nowMs) == .rejected("off"), "enqueue while switch is off must return off")
            expect(!(await q.isEnabledForFlush()), "enqueue while off must never turn switch on")
            expect(await q.snapshot().pendingCount == 1, "enqueue while off must store nothing")

            // Explicit opt-in enables switch; enqueue now queues and flush sees entry
            await q.setEnabled(true)
            expect(await q.enqueue(cid: start, start: start, end: end, nowMs: nowMs) == .queued, "enqueue queues after explicit opt-in")
            expect(await q.isEnabledForFlush(), "isEnabledForFlush true after explicit opt-in")
            expect(await q.nextPendingIfEnabled() != nil, "nextPendingIfEnabled returns entry when switch is on")

            // disable() turns switch off even if an enabled queue file survives on disk
            expect(await q.disable(), "disable ok")
            expect(!(await q.isEnabledForFlush()), "disable turns switch off")
            expect(await q.nextPendingIfEnabled() == nil, "disable leaves nothing to flush")
            expect(await q.enqueue(cid: start + 1_000, start: start, end: end, nowMs: nowMs) == .rejected("off"), "enqueue after disable must return off")
            expect(await q.snapshot().pendingCount == 0, "enqueue after disable must store nothing")
            try! survivingEnabledJSON.write(to: dir.appendingPathComponent(HealthQueueCore.fileName))
            let qReloaded = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: sw)
            expect(!(await qReloaded.isEnabledForFlush()), "surviving enabled:true file must never flush while UserDefaults switch is off")
            expect(await qReloaded.nextPendingIfEnabled() == nil, "nextPendingIfEnabled must stay nil with surviving file when switch is off")
            expect(await qReloaded.enqueue(cid: start + 2_000, start: start, end: end, nowMs: nowMs) == .rejected("off"), "enqueue with surviving enabled file while switch is off must return off")
            print("PASS: 8 native UserDefaults switch gates flush over surviving queue files")
        }

        print("ALL HEALTH QUEUE TESTS PASSED")
    }
}
EOF

swiftc -swift-version 6 -parse-as-library \
  "$REPO_ROOT/ios/Sources/GainPath/HealthQueueCore.swift" \
  "$TMP_DIR/main.swift" \
  -o "$TMP_DIR/test-health-queue"

"$TMP_DIR/test-health-queue"
