#!/usr/bin/env bash
set -euo pipefail

# Compiles the pure-Foundation HealthBodyCore for macOS
# and runs unit tests in a temporary directory.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gainpath-ios-health-body-test.XXXXXX")"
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
        let root = fm.temporaryDirectory.appendingPathComponent("gp-health-body-\(UUID().uuidString)", isDirectory: true)
        let suite = "gainpath.test.health.body.\(UUID().uuidString)"
        let sw = HealthBodyEnabledSwitch(suiteName: suite)
        defer { UserDefaults().removePersistentDomain(forName: suite) }
        defer { try? fm.removeItem(at: root) }

        let nowMs: Double = 1_800_000_000_000
        let nowDate = Date(timeIntervalSince1970: nowMs / 1000.0)
        let ownId = "io.github.shihatsu1.gainpath"

        // 1. Fat unit conversion & sync ID
        do {
            expect(HealthBodyCore.fatFromHealth(0.184) == 18.4, "0.184 -> 18.4%")
            expect(HealthBodyCore.fatFromHealth(0.1846) == 18.5, "rounding to 1 decimal")
            expect(abs(HealthBodyCore.fatToHealth(18.4) - 0.184) < 1e-9, "18.4% -> 0.184")
            expect(HealthBodyCore.syncIdentifier(type: "bodyMass", dk: "2026-12-29") == "gp-body-bodyMass-2026-12-29", "syncId format")
            print("PASS: 1 unit conversion and syncId")
        }

        // 2. Own sample detection (bundleId OR gp-body- prefix)
        do {
            expect(HealthBodyCore.isOwnSample(sourceBundleId: ownId, syncId: nil, ownBundleId: ownId), "own by bundleId")
            expect(HealthBodyCore.isOwnSample(sourceBundleId: "other.app", syncId: "gp-body-bodyMass-2026-12-29", ownBundleId: ownId), "own by syncId prefix")
            expect(!HealthBodyCore.isOwnSample(sourceBundleId: "com.apple.health", syncId: nil, ownBundleId: ownId), "foreign sample")
            print("PASS: 2 own sample detection")
        }

        // 3. pickNewestPerDay separates own vs foreign and keeps newest per (type, dk)
        do {
            let samples: [HealthBodyCore.BodySample] = [
                .init(type: "bodyMass", field: "w", dk: "2026-12-29", value: 75.0, at: 1000, uuid: "a", sourceBundleId: "com.apple.health", syncId: nil),
                .init(type: "bodyMass", field: "w", dk: "2026-12-29", value: 74.6, at: 2000, uuid: "b", sourceBundleId: "com.apple.health", syncId: nil),
                .init(type: "bodyMass", field: "w", dk: "2026-12-29", value: 74.8, at: 3000, uuid: "c", sourceBundleId: ownId, syncId: "gp-body-bodyMass-2026-12-29"),
                .init(type: "bodyFatPercentage", field: "fat", dk: "2026-12-29", value: 16.5, at: 1500, uuid: "d", sourceBundleId: "com.scale.app", syncId: nil)
            ]
            let picked = HealthBodyCore.pickNewestPerDay(samples: samples, ownBundleId: ownId)
            expect(picked.foreign.count == 2, "expected 2 foreign samples, got \(picked.foreign.count)")
            expect(picked.own.count == 1, "expected 1 own sample, got \(picked.own.count)")
            let fw = picked.foreign.first { $0.type == "bodyMass" }
            expect(fw?.uuid == "b" && fw?.value == 74.6, "newest foreign bodyMass must win")
            expect(picked.own.first?.uuid == "c", "own sample kept separately")
            print("PASS: 3 pickNewestPerDay")
        }

        // 4. Opt-in gate & atomic queue deduping
        do {
            let dir = root.appendingPathComponent("queue", isDirectory: true)
            let core = HealthBodyCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: sw)
            let sid = HealthBodyCore.syncIdentifier(type: "bodyMass", dk: "2026-12-29")
            expect(!(await core.enqueueUpsert(type: "bodyMass", field: "w", dk: "2026-12-29", value: 75, at: 1000, syncId: sid)), "must reject while off")
            expect(await core.nextPendingIfEnabled() == nil, "no pending while off")

            await core.setEnabled(true)
            expect(await core.enqueueUpsert(type: "bodyMass", field: "w", dk: "2026-12-29", value: 75, at: 1000, syncId: sid), "first upsert")
            expect(await core.enqueueUpsert(type: "bodyMass", field: "w", dk: "2026-12-29", value: 74.5, at: 2000, syncId: sid), "second upsert replaces first")
            expect(await core.snapshot().pendingCount == 1, "deduped by syncId")
            expect(await core.nextPendingIfEnabled()?.value == 74.5, "latest value kept")

            expect(await core.enqueueDelete(type: "bodyMass", field: "w", dk: "2026-12-29", syncId: sid), "delete replaces upsert")
            expect(await core.snapshot().pendingCount == 1, "still 1 op for syncId")
            expect(await core.nextPendingIfEnabled()?.kind == "delete", "kind is delete")
            let op = await core.nextPendingIfEnabled()!
            expect(await core.markDone(syncId: op.syncId, at: op.at, ver: op.ver), "markDone")
            expect(await core.snapshot().pendingCount == 0, "empty after markDone")
            print("PASS: 4 opt-in gate and queue deduping")
        }

        // 5. Anchors, own UUID map, disable keeps anchors, eraseAll removes everything
        do {
            let dir = root.appendingPathComponent("state", isDirectory: true)
            let core = HealthBodyCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: sw)
            await core.setEnabled(true)
            expect(await core.ackAnchors(["bodyMass": "abc123", "height": "xyz789"]), "ackAnchors")
            expect(await core.recordOwnUuid("u-1", field: "w", dk: "2026-12-29"), "recordOwnUuid")
            expect(await core.enqueueUpsert(type: "bodyMass", field: "w", dk: "2026-12-29", value: 75, at: 1000, syncId: "gp-body-bodyMass-2026-12-29"), "enqueue before disable")
            expect(await core.disable(), "disable ok")
            expect(await core.snapshot().pendingCount == 0, "disable drops pending")
            expect(await core.anchors()["bodyMass"] == "abc123", "disable keeps anchors")
            expect(await core.ownUuidKey("u-1") == "w:2026-12-29", "own uuid kept across disable")

            try? Data("x".utf8).write(to: dir.appendingPathComponent("health-body-queue.corrupt-1.json"))
            let er = await core.eraseAll()
            expect(er.ok, "eraseAll ok")
            expect(await core.anchors().isEmpty, "eraseAll clears anchors")
            expect(await core.ownUuidKey("u-1") == nil, "eraseAll clears own uuids")
            expect(!fm.fileExists(atPath: dir.appendingPathComponent(HealthBodyCore.queueFileName).path), "queue file removed")
            expect(!fm.fileExists(atPath: dir.appendingPathComponent(HealthBodyCore.stateFileName).path), "state file removed")
            expect(!fm.fileExists(atPath: dir.appendingPathComponent("health-body-queue.corrupt-1.json").path), "corrupt file removed")
            print("PASS: 5 anchors, disable, eraseAll")
        }

        // 6. Corrupt file quarantined without crash
        do {
            let dir = root.appendingPathComponent("corrupt", isDirectory: true)
            try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
            try! "{bad".data(using: .utf8)!.write(to: dir.appendingPathComponent(HealthBodyCore.queueFileName))
            let core = HealthBodyCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: sw)
            expect(await core.snapshot().pendingCount == 0, "corrupt yields empty state")
            let files = try! fm.contentsOfDirectory(atPath: dir.path)
            expect(files.contains(where: { $0.hasPrefix("health-body-queue.corrupt-") }), "corrupt quarantined: \(files)")
            print("PASS: 6 corrupt quarantine")
        }

        // 7. 10 years of daily data (21,900 samples) completes well under 2 s
        do {
            var samples: [HealthBodyCore.BodySample] = []
            samples.reserveCapacity(3650 * 6)
            for d in 0..<3650 {
                let dk = String(format: "%04d-%02d-%02d", 2016 + d / 365, ((d % 365) / 30) + 1, (d % 30) + 1)
                for type in HealthBodyCore.allTypes {
                    let field = HealthBodyCore.fieldName(for: type)!
                    samples.append(.init(type: type, field: field, dk: dk, value: 70.0 + Double(d % 10), at: Double(d) * 86_400_000, uuid: "u-\(d)-\(type)", sourceBundleId: "com.apple.health", syncId: nil))
                }
            }
            let t0 = Date()
            let picked = HealthBodyCore.pickNewestPerDay(samples: samples, ownBundleId: ownId)
            let elapsed = Date().timeIntervalSince(t0)
            expect(picked.foreign.count == 3650 * 6, "all day/type pairs kept")
            expect(elapsed < 2.0, "expected < 2s for 10 years of daily data, took \(elapsed)s")
            print(String(format: "PASS: 7 10y daily data (%.3fs)", elapsed))
        }

        // 8. T4b: Gregorian localDk/dayBounds, round3, ver in markDone, recordOwnUuid replaces old, ack removes own uuid, pendingOpsIfEnabled, isEmptyRead
        do {
            // Gregorian dk & dayBounds
            let d = Date(timeIntervalSince1970: 1_798_502_400) // 2026-12-29T00:00:00Z
            let dk = HealthBodyCore.localDk(from: d, timeZone: TimeZone(secondsFromGMT: 0)!)
            expect(dk == "2026-12-29", "localDk must use Gregorian calendar, got \(dk)")
            let bounds = HealthBodyCore.dayBounds(for: "2026-12-29", timeZone: TimeZone(secondsFromGMT: 0)!)
            expect(bounds != nil && bounds!.end.timeIntervalSince(bounds!.start) == 86400, "dayBounds must span 24h in UTC")

            // round3 for mass precision
            expect(HealthBodyCore.round3(81.82816) == 81.828, "round3 must keep 3 decimals")

            // ver in enqueueUpsert / markDone prevents dropping newer edit of same past day
            let dir = root.appendingPathComponent("t4b", isDirectory: true)
            let core = HealthBodyCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: sw)
            await core.setEnabled(true)
            let sid = HealthBodyCore.syncIdentifier(type: "bodyMass", dk: "2026-12-20")
            expect(await core.enqueueUpsert(type: "bodyMass", field: "w", dk: "2026-12-20", value: 74, at: 12000, ver: 1001, syncId: sid), "first ver")
            expect(await core.enqueueUpsert(type: "bodyMass", field: "w", dk: "2026-12-20", value: 75, at: 12000, ver: 1002, syncId: sid), "second ver")
            expect(await core.markDone(syncId: sid, at: 12000, ver: 1001), "old ver markDone completes without removing new ver")
            expect(await core.snapshot().pendingCount == 1, "newer ver stays pending")
            expect(await core.markDone(syncId: sid, at: 12000, ver: 1002), "new ver markDone")
            expect(await core.snapshot().pendingCount == 0, "queue empty after matching ver markDone")

            // Legacy queue JSON without ver decodes with ver == 1
            let legacyJSON = #"{"pending":[{"kind":"upsert","type":"bodyMass","field":"w","dk":"2026-12-20","value":74,"at":12000,"syncId":"gp-body-bodyMass-2026-12-20"}],"lastError":null}"#
            let legacyDecoded = try! JSONDecoder().decode(HealthBodyCore.QueueState.self, from: Data(legacyJSON.utf8))
            expect(legacyDecoded.pending.first?.ver == 1, "legacy op without ver defaults to 1")

            // pendingOpsIfEnabled returns all ops for non-blocking skip
            let sidFat = HealthBodyCore.syncIdentifier(type: "bodyFatPercentage", dk: "2026-12-20")
            expect(await core.enqueueUpsert(type: "bodyFatPercentage", field: "fat", dk: "2026-12-20", value: 16, at: 12000, ver: 2001, syncId: sidFat), "enqueue fat")
            expect(await core.enqueueUpsert(type: "bodyMass", field: "w", dk: "2026-12-20", value: 75, at: 12000, ver: 2002, syncId: sid), "enqueue w")
            let ops = await core.pendingOpsIfEnabled()
            expect(ops.count == 2, "pendingOpsIfEnabled returns all pending ops")

            // recordOwnUuid forgets earlier uuid of same field+day; ackAnchors removes own uuids
            expect(await core.recordOwnUuid("old-u", field: "w", dk: "2026-12-20"), "record old uuid")
            expect(await core.recordOwnUuid("new-u", field: "w", dk: "2026-12-20"), "record new uuid")
            expect(await core.ownUuidKey("old-u") == nil, "old uuid must be forgotten when replaced")
            expect(await core.ownUuidKey("new-u") == "w:2026-12-20", "new uuid is current")
            expect(await core.ackAnchors(["bodyMass": "a2"], removeOwnUuids: ["new-u"]), "ackAnchors removes own uuid")
            expect(await core.ownUuidKey("new-u") == nil, "new uuid removed on ack")

            // Failed pull page never sets emptyRead true
            expect(!HealthBodyCore.isEmptyRead(anyFailed: true, anyAnchorBefore: false, totalAdded: 0, deletedCount: 0), "failed pull must not be emptyRead")
            expect(HealthBodyCore.isEmptyRead(anyFailed: false, anyAnchorBefore: false, totalAdded: 0, deletedCount: 0), "clean empty initial pull is emptyRead")
            print("PASS: 8 T4b core checks")
        }

        print("ALL HEALTH BODY CORE TESTS PASSED")
    }
}
EOF

swiftc -swift-version 6 -parse-as-library \
  "$REPO_ROOT/ios/Sources/GainPath/HealthBodyCore.swift" \
  "$TMP_DIR/main.swift" \
  -o "$TMP_DIR/test-health-body"

"$TMP_DIR/test-health-body"
