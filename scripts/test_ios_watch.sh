#!/usr/bin/env bash
set -euo pipefail

# Compiles the pure-Foundation watch protocol, flow reducer, inbox core,
# and HealthQueueCore for macOS and runs unit tests in a temporary directory.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/gainpath-ios-watch-test.XXXXXX")"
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
        let root = fm.temporaryDirectory.appendingPathComponent("gp-watch-test-\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: root) }

        let nowMs: Double = 1_800_000_000_000
        let nowDate = Date(timeIntervalSince1970: nowMs / 1000.0)

        // MARK: - WatchModel tolerant decode & version check
        do {
            let validJSON = """
            {"v":2,"wid":"w1","rev":2,"startedAt":1000,"unit":"kg","exi":0,"block":null,"restRef":null,"restEnd":null,"restTotal":null,"pending":false,"health":true,"extraField":"ignored","done":{"src":"s1","n":1,"extra":true},"ask":[{"k":"Hack squat","name":"Hack squat","extra":1}],"rest":{"work":90,"warm":60},"str":{"log":"Log"},"items":[{"u":"i1","name":"Bench","phoneOnly":false,"hold":false,"best":null,"bw":false,"pyr":false,"setup":false,"first":null,"base":0,"feel":null,"opts":[60,62.5],"sets":[{"u":"set1","t":"x","w":60,"r":8,"done":false,"unknown":42}]}]}
            """.data(using: .utf8)!
            guard case .ok(let st) = WatchState.decode(from: validJSON) else {
                fail("expected .ok for valid v2 state with unknown fields")
            }
            expect(st.wid == "w1" && st.items.count == 1 && st.items[0].sets[0].r == 8 && st.ask.count == 1, "decoded state mismatch")

            let oldVersionJSON = """
            {"v":1,"wid":"w1","items":[]}
            """.data(using: .utf8)!
            guard case .unsupportedVersion(let oldV, _) = WatchState.decode(from: oldVersionJSON) else {
                fail("expected .unsupportedVersion for v1")
            }
            expect(oldV == 1, "unexpected v1 version: \(oldV)")

            let badVersionJSON = """
            {"v":99,"wid":"w1","items":[]}
            """.data(using: .utf8)!
            guard case .unsupportedVersion(let ver, let msg) = WatchState.decode(from: badVersionJSON) else {
                fail("expected .unsupportedVersion for v99")
            }
            expect(ver == 99 && msg == "update GainPath", "unexpected version message: \(ver) \(msg)")
            print("PASS: model tolerant decode and version check (v2)")
        }

        // MARK: - WatchInboxCore tests
        do {
            let dir = root.appendingPathComponent("inbox", isDirectory: true)
            let inbox = WatchInboxCore(baseDirectory: dir, now: { nowDate })

            expect(await inbox.append(id: "c1", json: #"{"id":"c1","n":1}"#) == .appended, "append c1")
            expect(await inbox.append(id: "c2", json: #"{"id":"c2","n":2}"#) == .appended, "append c2")
            expect(await inbox.append(id: "c1", json: #"{"id":"c1","n":1}"#) == .duplicate, "dedupe c1")

            let listed = await inbox.list()
            expect(listed.map(\.id) == ["c1", "c2"], "order preserved")

            // Restart (fresh actor instance reading same file)
            let inbox2 = WatchInboxCore(baseDirectory: dir, now: { nowDate })
            expect(await inbox2.list().map(\.id) == ["c1", "c2"], "survives restart")

            expect(await inbox2.remove(ids: ["c1"]), "remove c1")
            expect(await inbox2.list().map(\.id) == ["c2"], "only c2 remains")

            // Corrupt file set aside
            let corruptDir = root.appendingPathComponent("inbox-corrupt", isDirectory: true)
            try! fm.createDirectory(at: corruptDir, withIntermediateDirectories: true)
            try! "{broken".data(using: .utf8)!.write(to: corruptDir.appendingPathComponent(WatchInboxCore.fileName))
            let corruptInbox = WatchInboxCore(baseDirectory: corruptDir, now: { nowDate })
            expect(await corruptInbox.list().isEmpty, "corrupt yields empty")
            let corruptFiles = try! fm.contentsOfDirectory(atPath: corruptDir.path)
            expect(corruptFiles.contains(where: { $0.hasPrefix("watch-inbox.corrupt-") }), "corrupt file quarantined")

            // Erase removes main and corrupt files
            let eraseRes = await corruptInbox.eraseAll()
            expect(eraseRes.ok, "eraseAll ok")
            let afterErase = try! fm.contentsOfDirectory(atPath: corruptDir.path)
            expect(!afterErase.contains(where: { $0.hasPrefix("watch-inbox") }), "eraseAll removes all watch-inbox files")
            print("PASS: inbox dedupe, order, remove, restart, corrupt, erase")
        }

        // MARK: - WatchFlow: normal + warm-up + rate + overall + finished
        do {
            let warm = WatchSet(u: "s0", t: "w", w: 40, r: 10, done: false)
            let w1 = WatchSet(u: "s1", t: "x", w: 60, r: 8, done: false)
            let w2 = WatchSet(u: "s2", t: "x", w: 60, r: 8, done: false)
            let item = WatchItem(u: "i1", name: "Bench Press", opts: [60, 62.5], sets: [warm, w1, w2])
            let base = WatchState(wid: "w1", rev: 1, unit: "kg", exi: 0, rest: WatchRestConfig(work: 90, warm: 45), items: [item])

            // Warm-up uses warm rest (45 s)
            let afterWarm = WatchFlow.apply(base, command: .log(src: "A", n: 1, wid: "w1", at: nowMs, unit: "kg", item: "i1", set: "s0", w: 40, r: 10))
            expect(afterWarm.restEnd == nowMs + 45_000, "warm-up must use warm rest")
            expect(afterWarm.items[0].sets[0].done, "warm-up done")

            // Work set 1 changes weight & reps -> spreads to later undone work set 2
            let afterW1 = WatchFlow.apply(afterWarm, command: .log(src: "A", n: 2, wid: "w1", at: nowMs + 50_000, unit: "kg", item: "i1", set: "s1", w: 62.5, r: 6))
            expect(afterW1.restEnd == nowMs + 50_000 + 90_000, "work set uses work rest")
            expect(afterW1.items[0].sets[2].w == 62.5 && afterW1.items[0].sets[2].r == 6, "w/r spread to later undone work set")

            // Work set 2 (last set) -> rest screen shows rating due
            let afterW2 = WatchFlow.apply(afterW1, command: .log(src: "A", n: 3, wid: "w1", at: nowMs + 200_000, unit: "kg", item: "i1", set: "s2", w: 62.5, r: 6))
            if case .rest(_, let ref, let rateItem, _) = WatchFlow.screen(for: afterW2, now: nowMs + 201_000) {
                expect(ref == "s2" && rateItem?.u == "i1", "rating due during rest after last set")
            } else {
                fail("expected .rest with rating due after last set")
            }

            // Rating keeps the rest running, as the iPhone does; after it, overall (last exercise)
            let afterRate = WatchFlow.apply(afterW2, command: .rate(src: "A", n: 4, wid: "w1", at: nowMs + 205_000, unit: "kg", item: "i1", feel: "good"))
            if case .rest(_, _, let rateItem, _) = WatchFlow.screen(for: afterRate, now: nowMs + 206_000) {
                expect(rateItem == nil, "rated once, not asked again")
            } else {
                fail("rest must go on after the rating")
            }
            expect(WatchFlow.screen(for: afterRate, now: nowMs + 291_000) == .overall, "last exercise rated, rest over -> overall")

            // Finish -> finished
            let afterFinish = WatchFlow.apply(afterRate, command: .finish(src: "A", n: 5, wid: "w1", at: nowMs + 210_000, unit: "kg", feel: "good", kcal: 210))
            expect(WatchFlow.screen(for: afterFinish, now: nowMs + 211_000) == .finished, "finish -> finished")

            // Repeated command ignored
            let repeatLog = WatchFlow.apply(afterW1, command: .log(src: "A", n: 9, wid: "w1", at: nowMs + 60_000, unit: "kg", item: "i1", set: "s1", w: 100, r: 1))
            expect(repeatLog.items[0].sets[1].w == 62.5, "repeated log on done set must be ignored")

            // Stale wid ignored
            let staleWid = WatchFlow.apply(base, command: .log(src: "A", n: 1, wid: "old", at: nowMs, unit: "kg", item: "i1", set: "s0", w: 99, r: 1))
            expect(!staleWid.items[0].sets[0].done, "stale wid must be ignored")
            print("PASS: flow normal, warm-up, last exercise, overall, finished, repeat, stale wid")
        }

        // MARK: - WatchFlow: superset
        do {
            let a = WatchItem(u: "a", name: "Pull-up", g: 0, ge: 1, sets: [
                WatchSet(u: "a1", t: "x", w: 0, r: 8),
                WatchSet(u: "a2", t: "x", w: 0, r: 8)
            ])
            let b = WatchItem(u: "b", name: "Dip", g: 0, ge: 1, sets: [
                WatchSet(u: "b1", t: "x", w: 0, r: 10),
                WatchSet(u: "b2", t: "x", w: 0, r: 10)
            ])
            let c = WatchItem(u: "c", name: "Curl", sets: [WatchSet(u: "c1", t: "x", w: 12, r: 12)])
            var s = WatchState(wid: "ss", exi: 0, rest: WatchRestConfig(work: 90, warm: 60), items: [a, b, c])

            // A1 -> B1 with NO rest
            s = WatchFlow.apply(s, command: .log(src: "A", n: 1, wid: "ss", at: nowMs, unit: "kg", item: "a", set: "a1", w: 0, r: 8))
            expect(s.restEnd == nil && s.exi == 1, "superset A1 -> B1 no rest")

            // B1 -> rest -> A2
            s = WatchFlow.apply(s, command: .log(src: "A", n: 2, wid: "ss", at: nowMs + 10_000, unit: "kg", item: "b", set: "b1", w: 0, r: 10))
            expect(s.restEnd != nil && s.exi == 0, "superset B1 -> rest then A2")

            // A2 -> B2 no rest
            s = WatchFlow.apply(s, command: .log(src: "A", n: 3, wid: "ss", at: nowMs + 120_000, unit: "kg", item: "a", set: "a2", w: 0, r: 8))
            expect(s.restEnd == nil && s.exi == 1, "superset A2 -> B2 no rest")

            // B2 -> group done, normal rest running, rate A then B during rest, then move to C after rest
            s = WatchFlow.apply(s, command: .log(src: "A", n: 4, wid: "ss", at: nowMs + 130_000, unit: "kg", item: "b", set: "b2", w: 0, r: 10))
            expect(s.restEnd == nowMs + 130_000 + 90_000, "superset done -> normal work rest")
            if case .rest(_, let ref, let rateItem, let next) = WatchFlow.screen(for: s, now: nowMs + 131_000) {
                expect(ref == "b2" && rateItem?.u == "a", "rate first item in group during rest")
                expect(next == .exercise(name: "Curl"), "next target during group rest is exercise after group")
            } else { fail("expected .rest with rateItem a") }

            s = WatchFlow.apply(s, command: .rate(src: "A", n: 5, wid: "ss", at: nowMs + 132_000, unit: "kg", item: "a", feel: "hard"))
            if case .rest(_, _, let rateItem, _) = WatchFlow.screen(for: s, now: nowMs + 133_000) {
                expect(rateItem?.u == "b", "rate second item in group next during rest")
            } else { fail("expected .rest with rateItem b") }

            s = WatchFlow.apply(s, command: .rate(src: "A", n: 6, wid: "ss", at: nowMs + 134_000, unit: "kg", item: "b", feel: "good"))
            if case .rest(_, _, let rateItem, let next) = WatchFlow.screen(for: s, now: nowMs + 135_000) {
                expect(rateItem == nil && next == .exercise(name: "Curl"), "all rated during rest -> rest continues to C")
            } else { fail("expected .rest with nil rateItem") }
            if case .set(let it, let set) = WatchFlow.screen(for: s, now: nowMs + 230_000) {
                expect(it.u == "c" && set.u == "c1", "after group rest ends -> item after group")
            } else { fail("expected .set(c, c1)") }
            print("PASS: flow superset")
        }

        // MARK: - WatchFlow: 3-exercise circuit, unequal sets, skip rest, group last in workout
        do {
            let a = WatchItem(u: "a", name: "Bench", g: 0, ge: 2, sets: [
                WatchSet(u: "a1", t: "x", w: 60, r: 8),
                WatchSet(u: "a2", t: "x", w: 60, r: 8)
            ])
            let b = WatchItem(u: "b", name: "Curl", g: 0, ge: 2, sets: [
                WatchSet(u: "b1", t: "x", w: 12, r: 10)
            ])
            let c = WatchItem(u: "c", name: "Squat", g: 0, ge: 2, sets: [
                WatchSet(u: "c1", t: "x", w: 80, r: 5)
            ])
            var s = WatchState(wid: "cir", exi: 0, rest: WatchRestConfig(work: 90, warm: 60), items: [a, b, c])
            s = WatchFlow.apply(s, command: .log(src: "A", n: 1, wid: "cir", at: nowMs, unit: "kg", item: "a", set: "a1", w: 60, r: 8))
            s = WatchFlow.apply(s, command: .log(src: "A", n: 2, wid: "cir", at: nowMs + 1000, unit: "kg", item: "b", set: "b1", w: 12, r: 10))
            s = WatchFlow.apply(s, command: .log(src: "A", n: 3, wid: "cir", at: nowMs + 2000, unit: "kg", item: "c", set: "c1", w: 80, r: 5))
            // Between rounds: B and C have no sets left, A still has a2 -> NO rating during rest!
            if case .rest(_, _, let rateItem, _) = WatchFlow.screen(for: s, now: nowMs + 3000) {
                expect(rateItem == nil, "no rating during between-round rest with unequal sets")
            } else { fail("expected between-round .rest") }
            // Finish A2 -> rest with rating for A, B, C in order; next target is .overall (group is last)
            s = WatchFlow.apply(s, command: .log(src: "A", n: 4, wid: "cir", at: nowMs + 100_000, unit: "kg", item: "a", set: "a2", w: 60, r: 8))
            if case .rest(_, let ref, let rateItem, let next) = WatchFlow.screen(for: s, now: nowMs + 101_000) {
                expect(ref == "a2" && rateItem?.u == "a" && next == .overall, "last group rest rates A and targets overall")
            } else { fail("expected last group .rest") }
            // Skip rest before rating -> asks A, B, C on rate screen, then .overall
            s = WatchFlow.apply(s, command: .skip(src: "A", n: 5, wid: "cir", at: nowMs + 102_000, unit: "kg", ref: "a2"))
            for (idx, expectedU) in ["a", "b", "c"].enumerated() {
                if case .rate(let it) = WatchFlow.screen(for: s, now: nowMs + 103_000) {
                    expect(it.u == expectedU, "rate \(expectedU) after skipping rest")
                } else { fail("expected .rate(\(expectedU))") }
                s = WatchFlow.apply(s, command: .rate(src: "A", n: 6 + idx, wid: "cir", at: nowMs + 104_000, unit: "kg", item: expectedU, feel: "good"))
            }
            expect(WatchFlow.screen(for: s, now: nowMs + 105_000) == .overall, "last group all rated -> overall")
            print("PASS: flow circuit, unequal sets, skip rest, last group")
        }

        // MARK: - WatchFlow: pyramid, phoneOnly, skipped set
        do {
            let pyr = WatchItem(
                u: "p",
                name: "Squat",
                pyr: true,
                ramp: ["100": [90, 80]],
                sets: [
                    WatchSet(u: "p1", t: "x", w: 95, r: 5),
                    WatchSet(u: "p2", t: "x", w: 85, r: 8),
                    WatchSet(u: "p3", t: "x", w: 75, r: 10)
                ]
            )
            var s = WatchState(wid: "pw", exi: 0, items: [pyr])
            s = WatchFlow.apply(s, command: .log(src: "A", n: 1, wid: "pw", at: nowMs, unit: "kg", item: "p", set: "p1", w: 100, r: 6))
            expect(s.items[0].sets[1].w == 90 && s.items[0].sets[2].w == 80, "pyr ramp updates later undone work sets")
            expect(s.items[0].sets[1].r == 8 && s.items[0].sets[2].r == 10, "pyr reps never spread")

            // Other weight change in pyr stays on that set
            s = WatchFlow.apply(s, command: .log(src: "A", n: 2, wid: "pw", at: nowMs + 100_000, unit: "kg", item: "p", set: "p2", w: 92.5, r: 7))
            expect(s.items[0].sets[2].w == 80, "pyr non-first set weight does not spread")

            // phoneOnly -> onPhone
            let ph = WatchItem(u: "ph", name: "Phone step", phoneOnly: true, sets: [WatchSet(u: "ph1", t: "x", w: 0, r: 60)])
            let ps = WatchState(wid: "p2", exi: 0, items: [ph])
            if case .onPhone(let item) = WatchFlow.screen(for: ps, now: nowMs) {
                expect(item?.u == "ph", "phoneOnly shows onPhone")
            } else { fail("expected .onPhone") }

            // hold -> .hold screen, seconds never spread, r < 1 ignored
            let holdItem = WatchItem(u: "h1", name: "Plank", hold: true, best: 55, bw: true, sets: [
                WatchSet(u: "h1-x1", t: "x", w: 0, r: 0),
                WatchSet(u: "h1-x2", t: "x", w: 0, r: 0)
            ])
            var hs = WatchState(wid: "hw", exi: 0, rest: WatchRestConfig(work: 90, warm: 60), items: [holdItem])
            if case .hold(let it, let set) = WatchFlow.screen(for: hs, now: nowMs) {
                expect(it.u == "h1" && set.u == "h1-x1", "hold shows .hold screen")
            } else { fail("expected .hold") }
            hs = WatchFlow.apply(hs, command: .log(src: "A", n: 1, wid: "hw", at: nowMs, unit: "kg", item: "h1", set: "h1-x1", w: 0, r: 0))
            expect(!hs.items[0].sets[0].done, "hold log with r < 1 must be ignored")
            hs = WatchFlow.apply(hs, command: .log(src: "A", n: 2, wid: "hw", at: nowMs, unit: "kg", item: "h1", set: "h1-x1", w: 0, r: 45))
            expect(hs.items[0].sets[0].done && hs.items[0].sets[0].r == 45 && hs.items[0].sets[1].r == 0, "hold seconds must not spread")

            // Hold timer persistence & clearing rules (T12 rule: pending overlay keeps running hold; confirmed nil clears it)
            let ht = WatchHoldTimer(wid: "hw", set: "h1-x2", startedAt: nowMs, secs: nil, bestAlerted: false)
            let pendingStart = [WatchCommand.holdStart(src: "A", n: 3, wid: "hw", at: nowMs, unit: "kg", item: "h1", set: "h1-x2", target: 30)]
            expect(WatchFlow.reconcileHold(ht, state: hs, endedWid: nil, overlay: pendingStart) == ht, "pending holdStart keeps running hold timer against nil holdSet")
            expect(WatchFlow.reconcileHold(ht, state: hs, endedWid: nil, overlay: []) == nil, "confirmed running hold clears when iPhone state has no holdSet")
            var hsDone = hs
            hsDone.items[0].sets[1].done = true
            expect(WatchFlow.reconcileHold(ht, state: hsDone, endedWid: nil) == nil, "state showing set done clears hold timer")
            expect(WatchFlow.reconcileHold(ht, state: hs, endedWid: "hw") == nil, "ended workout clears hold timer")
            expect(WatchFlow.reconcileHold(ht, state: WatchState(wid: "other", items: []), endedWid: nil) == nil, "changed workout clears hold timer")

            // first weight + pyramid ramp + stable ids matching JS
            let firstSetup = WatchFirstSetup(
                def: 60,
                opts: [55, 60, 65],
                sets: [
                    "55": [WatchFirstSetTuple(t: "x", w: 55, r: 12), WatchFirstSetTuple(t: "x", w: 57.5, r: 10), WatchFirstSetTuple(t: "x", w: 60, r: 8)],
                    "60": [WatchFirstSetTuple(t: "x", w: 60, r: 12), WatchFirstSetTuple(t: "x", w: 62.5, r: 10), WatchFirstSetTuple(t: "x", w: 65, r: 8)],
                    "65": [WatchFirstSetTuple(t: "x", w: 65, r: 12), WatchFirstSetTuple(t: "x", w: 67.5, r: 10), WatchFirstSetTuple(t: "x", w: 70, r: 8)]
                ]
            )
            let fwItem = WatchItem(u: "fw", name: "Bench", pyr: true, setup: true, first: firstSetup, sets: [
                WatchSet(u: "fw-x1", t: "x", w: 60, r: 12),
                WatchSet(u: "fw-x2", t: "x", w: 62.5, r: 10),
                WatchSet(u: "fw-x3", t: "x", w: 65, r: 8)
            ])
            var fs = WatchState(wid: "fww", exi: 0, items: [fwItem])
            if case .first(let it, let f) = WatchFlow.screen(for: fs, now: nowMs) {
                expect(it.u == "fw" && f.def == 60, "setup item with first shows .first")
            } else { fail("expected .first") }
            fs = WatchFlow.apply(fs, command: .first(src: "A", n: 1, wid: "fww", at: nowMs, unit: "kg", item: "fw", w: 65))
            expect(!fs.items[0].setup && fs.items[0].first == nil, "first clears setup and first")
            expect(fs.items[0].sets.map(\.u) == ["fw-x1", "fw-x2", "fw-x3"], "first builds stable ids equal to JS")
            expect(fs.items[0].sets.map(\.w) == [65, 67.5, 70], "first replaces sets from first.sets")
            expect(fs.items[0].opts == [55, 60, 65, 67.5, 70], "first opts must include first.opts plus built set weights sorted: got \(fs.items[0].opts)")
            expect(fs.items[0].ramp == nil, "first must leave iPhone-supplied ramp unchanged (not derive from setup tuples)")
            if case .set(let it, let s) = WatchFlow.screen(for: fs, now: nowMs) {
                expect(it.u == "fw" && s.u == "fw-x1", "after first shows .set")
            } else { fail("expected .set after first") }

            // W3 #5: lbs 45 lb first weight adds 22.5 lb warm-up to opts; deload pyramid preserves iPhone ramp
            let lbsSetup = WatchFirstSetup(
                def: 45,
                opts: [40, 45, 50],
                sets: [
                    "45": [WatchFirstSetTuple(t: "w", w: 22.5, r: 10), WatchFirstSetTuple(t: "x", w: 45, r: 8)]
                ]
            )
            var lbsState = WatchState(wid: "lbs45", unit: "lbs", exi: 0, items: [
                WatchItem(u: "lb", name: "Bench", setup: true, first: lbsSetup, sets: [WatchSet(u: "lb-x1", t: "x", w: 45, r: 8)])
            ])
            lbsState = WatchFlow.apply(lbsState, command: .first(src: "A", n: 1, wid: "lbs45", at: nowMs, unit: "lbs", item: "lb", w: 45))
            expect(lbsState.items[0].opts == [22.5, 40, 45, 50], "lbs 45 first must include 22.5 warm-up in opts: \(lbsState.items[0].opts)")

            let deloadPyrSetup = WatchFirstSetup(
                def: 45,
                opts: [45, 50],
                sets: [
                    "45": [WatchFirstSetTuple(t: "x", w: 45, r: 12), WatchFirstSetTuple(t: "x", w: 45, r: 10), WatchFirstSetTuple(t: "x", w: 45, r: 8)]
                ]
            )
            var dpState = WatchState(wid: "dp", unit: "kg", exi: 0, items: [
                WatchItem(u: "dp1", name: "Bench", pyr: true, ramp: ["45": [47.5, 50]], setup: true, first: deloadPyrSetup, sets: [
                    WatchSet(u: "dp1-x1", t: "x", w: 45, r: 12),
                    WatchSet(u: "dp1-x2", t: "x", w: 45, r: 10),
                    WatchSet(u: "dp1-x3", t: "x", w: 45, r: 8)
                ])
            ])
            dpState = WatchFlow.apply(dpState, command: .first(src: "A", n: 1, wid: "dp", at: nowMs, unit: "kg", item: "dp1", w: 45))
            expect(dpState.items[0].ramp?["45"] == [47.5, 50], "deload pyramid must keep iPhone-supplied ascending ramp")

            // W3 #6 + W4 #6: weighted hold persists weight & unit, restores and selects by value; removed weight stays in shown options until changed
            let oldHoldJSON = #"{"wid":"hw","set":"h1-x1","startedAt":1000,"bestAlerted":false}"#.data(using: .utf8)!
            let decodedOldHold = try! JSONDecoder().decode(WatchHoldTimer.self, from: oldHoldJSON)
            expect(decodedOldHold.weight == nil && decodedOldHold.unit == nil, "old WatchHoldTimer decodes without weight/unit")
            let weightedH = WatchHoldTimer(wid: "hw", set: "hi-x1", startedAt: nowMs, secs: nil, bestAlerted: false, weight: 15, unit: "kg")
            let weightedData = try! JSONEncoder().encode(weightedH)
            let weightedDecoded = try! JSONDecoder().decode(WatchHoldTimer.self, from: weightedData)
            expect(weightedDecoded.weight == 15 && weightedDecoded.unit == "kg", "weighted hold keeps weight and unit")
            expect(WatchFlow.reconcileHoldWeight(savedWeight: 15, savedUnit: "kg", fallbackWeight: 10, opts: [5, 10, 12.5, 15, 20], currentUnit: "kg") == 3, "reconcile selects by value when opts change")
            let keptMissing = WatchFlow.resolveHoldWeights(savedWeight: 15, savedUnit: "kg", fallbackWeight: 10, opts: [5, 10, 20], currentUnit: "kg")
            expect(keptMissing.options == [5, 10, 15, 20] && keptMissing.index == 2 && keptMissing.weight == 15, "removed chosen weight must stay selected and shown in sorted options")
            let keptConverted = WatchFlow.resolveHoldWeights(savedWeight: 15, savedUnit: "kg", fallbackWeight: 20, opts: [25, 30, 35], currentUnit: "lbs")
            expect(keptConverted.options == [25, 30, 33.1, 35] && keptConverted.index == 2 && keptConverted.weight == 33.1, "removed converted weight must stay selected and shown in new unit")
            let afterUserChange = WatchFlow.resolveHoldWeights(savedWeight: 20, savedUnit: "kg", fallbackWeight: 10, opts: [5, 10, 20], currentUnit: "kg")
            expect(afterUserChange.options == [5, 10, 20] && afterUserChange.index == 2, "once user picks an option, removed weight drops out")

            // W3 #7 + W4 #7: failed updateHold returns .writeFailed and keeps previous timer; serialized mutations apply to latest saved timer
            let failHoldDir = root.appendingPathComponent("watch-hold-fail", isDirectory: true)
            let failHoldOutbox = WatchOutbox(baseDirectory: failHoldDir)
            let initialHold = WatchHoldTimer(wid: "hf", set: "s1", startedAt: nowMs, secs: nil, bestAlerted: false, weight: 10, unit: "kg")
            guard case .saved = await failHoldOutbox.setHold(initialHold) else { fail("expected initial setHold to save") }
            // Stop then weight change queued against the latest saved timer must NOT restart the hold
            guard case .saved = await failHoldOutbox.updateHold({ WatchFlow.applyHoldMutation(.stop(wid: "hf", set: "s1", secs: 42, weight: 10, unit: "kg"), to: $0) }) else {
                fail("expected stop mutation to save")
            }
            guard case .saved(let afterWeightSnap) = await failHoldOutbox.updateHold({ WatchFlow.applyHoldMutation(.setWeight(wid: "hf", set: "s1", weight: 15, unit: "kg"), to: $0) }) else {
                fail("expected weight mutation to save")
            }
            expect(afterWeightSnap.hold?.startedAt == nil && afterWeightSnap.hold?.secs == 42 && afterWeightSnap.hold?.weight == 15, "weight change after stop must keep timer stopped at 42s with weight 15")
            // adjustSecs on a running timer must be a no-op
            let running = WatchHoldTimer(wid: "hf", set: "s1", startedAt: nowMs, secs: nil, bestAlerted: false, weight: 10, unit: "kg")
            expect(WatchFlow.applyHoldMutation(.adjustSecs(wid: "hf", set: "s1", secs: 50, weight: 10, unit: "kg"), to: running) == running, "adjustSecs must not overwrite a running timer")
            // T8: old WatchHoldTimer JSON without target decodes; start/setTarget/stop/autoStop/expireHoldIfNeeded
            let noTargetHoldJSON = #"{"wid":"hf","set":"s1","startedAt":1000,"bestAlerted":false}"#.data(using: .utf8)!
            let noTargetDecoded = try! JSONDecoder().decode(WatchHoldTimer.self, from: noTargetHoldJSON)
            expect(noTargetDecoded.target == nil, "old WatchHoldTimer JSON decodes with nil target")
            let startedWithTarget = WatchFlow.applyHoldMutation(.start(wid: "hf", set: "s1", startedAt: nowMs, target: 40, weight: nil, unit: nil), to: nil)
            let againStopped = WatchFlow.applyHoldMutation(.stop(wid: "hf", set: "s1", secs: 20, weight: nil, unit: nil), to: startedWithTarget)
            let againIdle = WatchFlow.applyHoldMutation(.again(wid: "hf", set: "s1"), to: againStopped)
            guard againIdle?.target == 40, againIdle?.secs == nil, againIdle?.startedAt == nil else { print("FAIL: Again must keep the chosen target"); exit(1) }
            guard WatchFlow.applyHoldMutation(.adjustSecs(wid: "hf", set: "s1", secs: 50, weight: nil, unit: nil), to: againStopped)?.secs == 50 else { print("FAIL: a corrected time may be longer than the target"); exit(1) }
            expect(startedWithTarget?.target == 40, "start stores target")
            let autoStopped = WatchFlow.applyHoldMutation(.autoStop(wid: "hf", set: "s1", secs: 60, weight: nil, unit: nil), to: startedWithTarget)
            expect(autoStopped?.startedAt == nil && autoStopped?.secs == 40 && autoStopped?.target == 40, "autoStop caps secs at target")
            let manualAfterAuto = WatchFlow.applyHoldMutation(.stop(wid: "hf", set: "s1", secs: 25, weight: nil, unit: nil), to: autoStopped)
            expect(manualAfterAuto == autoStopped, "manual stop after autoStop is a no-op")
            let autoAfterManual = WatchFlow.applyHoldMutation(.autoStop(wid: "hf", set: "s1", secs: 40, weight: nil, unit: nil), to: autoStopped)
            expect(autoAfterManual == autoStopped, "autoStop after stop is a no-op")
            let expiredHold = WatchFlow.expireHoldIfNeeded(startedWithTarget, nowMs: nowMs + 90_000)
            expect(expiredHold?.startedAt == nil && expiredHold?.secs == 40, "expired running hold becomes stopped at target")
            let tgtSet = WatchFlow.applyHoldMutation(.setTarget(wid: "hf", set: "s2", target: 50, weight: nil, unit: nil), to: nil)
            expect(tgtSet?.target == 50 && tgtSet?.startedAt == nil, "setTarget stores target while idle")
            // applyLog with tgt carries target to next sets of same item
            var tgtState = WatchState(wid: "tw", unit: "kg", exi: 0, items: [
                WatchItem(u: "ht1", name: "Plank", hold: true, target: 30, bw: true, sets: [
                    WatchSet(u: "ht1-x1", t: "x", w: 0, r: 0),
                    WatchSet(u: "ht1-x2", t: "x", w: 0, r: 0)
                ])
            ])
            tgtState = WatchFlow.apply(tgtState, command: .log(src: "A", n: 1, wid: "tw", at: nowMs, unit: "kg", item: "ht1", set: "ht1-x1", w: 0, r: 50, tgt: 50))
            expect(tgtState.items[0].target == 50, "applyLog with tgt keeps target on item for next sets")
            // T8: WatchStartMachine .refused polls without flashing .loading and recovers
            final class RefusedProbe: @unchecked Sendable {
                private let lock = NSLock()
                var seenPhases: [WatchStartMachine.Phase] = []
                var daysCall = 0
                func nextCall() -> Int { lock.lock(); defer { lock.unlock() }; daysCall += 1; return daysCall }
                func record(_ p: WatchStartMachine.Phase) { lock.lock(); defer { lock.unlock() }; seenPhases.append(p) }
                func sawLoading() -> Bool { lock.lock(); defer { lock.unlock() }; return seenPhases.contains(.loading) }
            }
            let probe = RefusedProbe()
            let machine = WatchStartMachine(
                timeoutNs: 1_000_000_000,
                pollIntervalNs: 1_000_000,
                minAutoDaysIntervalMs: 0,
                send: { _, reply in
                    if probe.nextCall() == 1 {
                        reply(.refused(why: "busy"))
                    } else {
                        reply(.days(items: [WatchDay(id: "push", name: "Push", n: 5, sug: true)], str: [:]))
                    }
                },
                sleep: { _ in try? await Task.sleep(nanoseconds: 5_000_000) },
                onPhaseChange: { phase in probe.record(phase) }
            )
            await machine.loadDays()
            expect(await machine.isPolling(), "WatchStartMachine must poll when refused")
            try? await Task.sleep(nanoseconds: 40_000_000)
            if case .list(let days, _) = await machine.currentPhase() {
                expect(days.count == 1 && days[0].id == "push", "WatchStartMachine recovers from refused to list")
            } else {
                fail("expected WatchStartMachine to recover to .list from .refused")
            }
            expect(!probe.sawLoading(), "WatchStartMachine must not flash .loading while polling from .refused")
            try! fm.removeItem(at: failHoldDir)
            try! Data("block".utf8).write(to: failHoldDir)
            let stoppedBeforeFail = afterWeightSnap.hold
            let failedAdjust = await failHoldOutbox.updateHold({ WatchFlow.applyHoldMutation(.adjustSecs(wid: "hf", set: "s1", secs: 99, weight: 15, unit: "kg"), to: $0) })
            if case .writeFailed(let snap) = failedAdjust {
                expect(snap.hold == stoppedBeforeFail, "failed updateHold must keep previous saved timer")
            } else { fail("expected .writeFailed on failed updateHold") }

            // W3 #8 + W4 #8: Crown and button bounds match; hold seconds fixed 1...10800
            expect(WatchFlow.clampMachineBase(-5) == 0 && WatchFlow.clampMachineBase(501) == 500 && WatchFlow.clampMachineBase(250) == 250, "machine base clamped to 0...500")
            expect(WatchFlow.maxHoldSeconds == 10800, "hold max is fixed at 10800")
            expect(WatchFlow.clampHoldSeconds(0) == 1 && WatchFlow.clampHoldSeconds(3700) == 3700 && WatchFlow.clampHoldSeconds(12000) == 10800, "hold seconds clamped to 1...10800")
            let clampedStop = WatchFlow.applyHoldMutation(.stop(wid: "hf", set: "s1", secs: 12000, weight: nil, unit: nil), to: running)
            expect(clampedStop?.secs == 10800, "measured hold seconds clamped to 10800")

            // base ask list -> waitingPhone -> cleared by incoming state
            var bs = WatchState(wid: "bw", exi: 0, ask: [
                WatchMachineAsk(k: "Hack squat", name: "Hack squat"),
                WatchMachineAsk(k: "Smith machine", name: "Smith machine")
            ], items: [WatchItem(u: "m1", name: "Hack squat", sets: [WatchSet(u: "m1-x1", t: "x", w: 40, r: 8)])])
            if case .ask(let m) = WatchFlow.screen(for: bs, now: nowMs) {
                expect(m.k == "Hack squat", "first ask is current machine")
            } else { fail("expected .ask") }
            bs = WatchFlow.apply(bs, command: .base(src: "A", n: 1, wid: "bw", at: nowMs, unit: "kg", k: "Hack squat", w: 30))
            if case .ask(let m) = WatchFlow.screen(for: bs, now: nowMs) {
                expect(m.k == "Smith machine", "next ask after first answered")
            } else { fail("expected second .ask") }
            bs = WatchFlow.apply(bs, command: .base(src: "A", n: 2, wid: "bw", at: nowMs, unit: "kg", k: "Smith machine", w: 0))
            expect(WatchFlow.screen(for: bs, now: nowMs) == .waitingPhone, "after last ask shows waitingPhone")

            // Superset containing a hold
            let shA = WatchItem(u: "sha", name: "Plank", hold: true, bw: true, g: 0, ge: 1, sets: [
                WatchSet(u: "sha-x1", t: "x", w: 0, r: 0),
                WatchSet(u: "sha-x2", t: "x", w: 0, r: 0)
            ])
            let shB = WatchItem(u: "shb", name: "Curl", g: 0, ge: 1, sets: [
                WatchSet(u: "shb-x1", t: "x", w: 12, r: 10),
                WatchSet(u: "shb-x2", t: "x", w: 12, r: 10)
            ])
            var shs = WatchState(wid: "shw", exi: 0, rest: WatchRestConfig(work: 90, warm: 60), items: [shA, shB])
            shs = WatchFlow.apply(shs, command: .log(src: "A", n: 1, wid: "shw", at: nowMs, unit: "kg", item: "sha", set: "sha-x1", w: 0, r: 40))
            expect(shs.exi == 1 && shs.restEnd == nil && shs.items[0].sets[1].r == 0, "superset hold goes to B with no rest and no seconds spread")

            // Skipped set: the first open work set, as on the iPhone
            let sk = WatchItem(u: "sk", name: "Row", sets: [
                WatchSet(u: "r1", t: "x", w: 50, r: 10, done: false),
                WatchSet(u: "r2", t: "x", w: 50, r: 10, done: true),
                WatchSet(u: "r3", t: "x", w: 50, r: 10, done: false)
            ])
            expect(WatchFlow.nextUndoneSet(in: sk)?.u == "r1", "a skipped set comes back as the next set")
            var skW = sk; skW.sets = [WatchSet(u: "w1", t: "w", w: 20, r: 10), WatchSet(u: "r1", t: "x", w: 50, r: 10, done: true)]
            expect(WatchFlow.nextUndoneSet(in: skW) == nil, "a warm-up left open never comes back")
            // Enqueueing a log for that set clears the persisted hold timer
            let holdDir = root.appendingPathComponent("watch-hold-test", isDirectory: true)
            let holdOutbox = WatchOutbox(baseDirectory: holdDir)
            let hState = WatchState(wid: "hw", unit: "kg", exi: 0, items: [
                WatchItem(u: "hi", name: "Plank", hold: true, bw: true, sets: [WatchSet(u: "hi-x1", t: "x", w: 0, r: 0)])
            ])
            _ = await holdOutbox.applyEnvelope(WatchEnvelope(seq: 1000, gen: 0, stateData: try! JSONEncoder().encode(hState), ended: nil))
            let savedH = WatchHoldTimer(wid: "hw", set: "hi-x1", startedAt: nowMs, secs: nil, bestAlerted: false)
            _ = await holdOutbox.setHold(savedH)
            let holdReloaded = await WatchOutbox(baseDirectory: holdDir).load().hold
            expect(holdReloaded == savedH, "hold timer must persist across WatchOutbox restart")
            _ = await holdOutbox.enqueueCommand { @Sendable src, n, gen in
                WatchCommand.log(src: src, n: n, wid: "hw", at: nowMs + 40_000, unit: "kg", gen: gen, item: "hi", set: "hi-x1", w: 0, r: 40)
            }
            expect(await holdOutbox.load().hold == nil, "logging hold set must clear persisted hold timer")

            print("PASS: flow pyramid, phoneOnly, hold, first, ask, superset hold, skipped set")
        }

        // MARK: - Overlay trimming by done.n, src, and different wid
        do {
            let cmd1 = WatchCommand.log(id: "o1", src: "srcA", n: 1, wid: "w1", at: nowMs, unit: "kg", item: "i1", set: "s1", w: 60, r: 8)
            let cmd2 = WatchCommand.log(id: "o2", src: "srcA", n: 2, wid: "w1", at: nowMs, unit: "kg", item: "i1", set: "s2", w: 60, r: 8)
            let st1 = WatchState(wid: "w1", done: WatchDone(src: "srcA", n: 1))
            expect(WatchFlow.trimOverlay([cmd1, cmd2], state: st1, src: "srcA").map(\.id) == ["o2"], "overlay drops n <= done.n")
            let st2 = WatchState(wid: "w1", done: WatchDone(src: "srcB", n: 99))
            expect(WatchFlow.trimOverlay([cmd1, cmd2], state: st2, src: "srcA").map(\.id) == ["o1", "o2"], "different src done.n does not drop srcA")
            let stOtherWid = WatchState(wid: "w2", done: WatchDone(src: "srcA", n: 99))
            expect(WatchFlow.trimOverlay([cmd1, cmd2], state: stOtherWid, src: "srcA").map(\.id) == ["o1", "o2"], "different wid state must never drop w1 overlay")
            print("PASS: overlay trim by done.n, src, and different wid")
        }

        // MARK: - Envelope ordering (old after new, new before old end, end+start unreachable, reset, reinstall)
        do {
            func encodeState(_ s: WatchState) -> Data {
                try! JSONEncoder().encode(s)
            }
            let stA = WatchState(wid: "wA", unit: "kg", exi: 0, items: [WatchItem(u: "i1", name: "Bench", sets: [WatchSet(u: "s1", t: "x", w: 60, r: 8)])])
            let stB = WatchState(wid: "wB", unit: "kg", exi: 0, items: [WatchItem(u: "i2", name: "Squat", sets: [WatchSet(u: "s2", t: "x", w: 100, r: 5)])])

            var disk = WatchDiskStore(meta: WatchMeta(src: "srcA", lastN: 1, lastSeq: 0, gen: 0))
            // Start wA at seq 100
            let r1 = WatchFlow.applyEnvelope(WatchEnvelope(seq: 100, gen: 0, stateData: encodeState(stA), ended: nil), to: disk)
            expect(r1.accepted && r1.store.state?.wid == "wA" && r1.store.meta.lastSeq == 100, "accept wA seq 100")
            disk = r1.store
            disk.overlay.append(WatchCommand.log(id: "cA1", src: "srcA", n: 1, wid: "wA", at: nowMs, unit: "kg", gen: 0, item: "i1", set: "s1", w: 60, r: 8))

            // Old after new: seq 90 dropped
            let rOld = WatchFlow.applyEnvelope(WatchEnvelope(seq: 90, gen: 0, stateData: encodeState(stB), ended: nil), to: disk)
            expect(!rOld.accepted && rOld.store.state?.wid == "wA", "old envelope seq <= lastSeq must be dropped")

            // New workout before old end / end + start while unreachable: seq 200 carries state=wB and ended=wA
            let rBoth = WatchFlow.applyEnvelope(WatchEnvelope(seq: 200, gen: 0, stateData: encodeState(stB), ended: WatchEnded(wid: "wA", how: "saved")), to: disk)
            expect(rBoth.accepted && rBoth.didChangeWorkoutWid, "switching wA->wB flags didChangeWorkoutWid")
            expect(rBoth.store.state?.wid == "wB", "state becomes wB")
            expect(rBoth.store.meta.endedWid == "wA" && rBoth.store.meta.endedHow == "saved", "wA marked ended")
            expect(rBoth.store.overlay.isEmpty, "wA overlay cleared because wA ended")
            disk = rBoth.store

            // Old end for wA arriving late (seq 150) is dropped
            let rLateEnd = WatchFlow.applyEnvelope(WatchEnvelope(seq: 150, gen: 0, stateData: nil, ended: WatchEnded(wid: "wA", how: "saved")), to: disk)
            expect(!rLateEnd.accepted && rLateEnd.store.state?.wid == "wB", "late end for wA dropped")

            // Reset with command under way: gen advances clock-based 0 -> 1
            disk.outbox.append(WatchCommand.log(id: "inflight", src: "srcA", n: 2, wid: "wB", at: nowMs, unit: "kg", gen: 0, item: "i2", set: "s2", w: 100, r: 5))
            disk.overlay.append(WatchCommand.log(id: "inflight", src: "srcA", n: 2, wid: "wB", at: nowMs, unit: "kg", gen: 0, item: "i2", set: "s2", w: 100, r: 5))
            let rReset = WatchFlow.applyEnvelope(WatchEnvelope(seq: 300, gen: 1, stateData: nil, ended: nil), to: disk)
            expect(rReset.accepted && rReset.didResetSession, "reset envelope accepted")
            expect(rReset.store.state == nil && rReset.store.outbox.isEmpty && rReset.store.overlay.isEmpty, "reset wipes state/outbox/overlay")
            expect(rReset.store.meta.gen == 1 && rReset.store.meta.src == "srcA" && rReset.store.meta.lastN == 1, "reset bumps gen and keeps src/lastN")

            // Phone side: clock-based gen & seq survive eraseAll and drop older-gen command
            let inboxDir = root.appendingPathComponent("inbox-gen", isDirectory: true)
            let genInbox = WatchInboxCore(baseDirectory: inboxDir, now: { nowDate })
            let s1 = await genInbox.nextSeq()
            let g1 = await genInbox.currentGen()
            expect(g1 == Int64(nowMs), "first creation gen comes from clock: \(g1)")
            expect(s1 == Int64(nowMs) + 1, "seq advances monotonically past initial clock: \(s1)")
            let s2 = await genInbox.nextSeq()
            expect(s2 == s1 + 1, "next seq monotonically increments past clock")
            _ = await genInbox.eraseAll()
            let resetPair = await genInbox.advanceGenForReset()
            expect(resetPair.ok && resetPair.gen == g1 + 1 && resetPair.seq > s2, "gen bumped and seq kept advancing across eraseAll")
            expect(await genInbox.append(id: "oldGen", json: #"{"id":"oldGen","gen":0}"#, gen: g1) == .dropped, "older gen command dropped and not stored")
            expect(await genInbox.list().isEmpty, "dropped command must not be stored")
            expect(await genInbox.append(id: "newGen", json: #"{"id":"newGen","gen":1}"#, gen: resetPair.gen) == .appended, "current gen command accepted")
            print("PASS: envelope ordering, clock-based reset generation, and reinstall seq from clock")
        }

        // MARK: - WatchFlow.screen block priority + ended A does not stop B + finish omits kcal
        do {
            let item = WatchItem(u: "i1", name: "Bench", sets: [WatchSet(u: "s1", t: "x", w: 60, r: 8)])
            let blockedPending = WatchState(
                wid: "wb",
                unit: "kg",
                exi: 0,
                block: "phone",
                restRef: "s1",
                restEnd: nowMs + 60_000,
                pending: true,
                items: [item]
            )
            if case .onPhone = WatchFlow.screen(for: blockedPending, now: nowMs) {
                // expected
            } else {
                fail("block:'phone' must take priority over pending and rest screen")
            }

            // ended: A with state: B must keep B running (didEndCurrent == false)
            let stB = WatchState(wid: "wB", unit: "kg", exi: 0, items: [item])
            let curB = WatchDiskStore(meta: WatchMeta(src: "srcA", lastN: 0, lastSeq: 10, gen: 1), state: stB)
            let envEndA = WatchEnvelope(seq: 20, gen: 1, stateData: try! JSONEncoder().encode(stB), ended: WatchEnded(wid: "wA", how: "saved"))
            let resEndA = WatchFlow.applyEnvelope(envEndA, to: curB)
            expect(resEndA.accepted && !resEndA.didEndCurrent && resEndA.store.state?.wid == "wB", "ended A must never end B")

            // finish omits kcal in both toDictionary and encode, while older JSON with kcal still decodes
            let finCmd = WatchCommand.finish(src: "srcA", n: 1, wid: "wB", at: nowMs, unit: "kg", gen: 1, feel: "good", kcal: 250)
            expect(finCmd.toDictionary()["kcal"] == nil, "finish toDictionary must omit kcal")
            let encodedFin = try! JSONEncoder().encode(finCmd)
            let encodedObj = try! JSONSerialization.jsonObject(with: encodedFin) as! [String: Any]
            expect(encodedObj["kcal"] == nil, "finish encode must omit kcal")
            let legacyJSON = #"{"id":"leg1","src":"s","n":1,"wid":"w","at":1000,"kind":"finish","unit":"kg","feel":"good","kcal":180.5}"#.data(using: .utf8)!
            let decodedLegacy = try! JSONDecoder().decode(WatchCommand.self, from: legacyJSON)
            expect(decodedLegacy.kcal == 180.5, "older finish command with kcal must still decode")
            print("PASS: block priority, ended A preserves B, finish omits kcal")
        }

        // MARK: - WatchOutbox single-file storage failure keeps state/screen
        do {
            let storeDir = root.appendingPathComponent("watch-store-fail", isDirectory: true)
            let outbox = WatchOutbox(baseDirectory: storeDir)
            let st = WatchState(wid: "wf", unit: "kg", exi: 0, items: [WatchItem(u: "i1", name: "Press", sets: [WatchSet(u: "s1", t: "x", w: 40, r: 8)])])
            let env = WatchEnvelope(seq: 1000, gen: 0, stateData: try! JSONEncoder().encode(st), ended: nil)
            let loadedRes = await outbox.applyEnvelope(env)
            expect(loadedRes.accepted && !loadedRes.writeFailed, "initial envelope persisted to single file")
            expect(fm.fileExists(atPath: storeDir.appendingPathComponent("watch-store.json").path), "watch-store.json exists")

            // Block future writes by replacing the directory with a regular file
            try! fm.removeItem(at: storeDir)
            try! Data("block".utf8).write(to: storeDir)
            let failRes = await outbox.enqueueCommand { @Sendable src, n, gen in
                WatchCommand.log(src: src, n: n, wid: "wf", at: nowMs, unit: "kg", gen: gen, item: "i1", set: "s1", w: 40, r: 8)
            }
            if case .writeFailed = failRes {
                // expected
            } else {
                fail("expected .writeFailed when watch-store.json cannot be written")
            }
            let snapAfter = await outbox.load()
            expect(snapAfter.outbox.isEmpty && snapAfter.overlay.isEmpty && snapAfter.meta.lastN == 0, "failed write must not advance outbox, overlay, or lastN")
            print("PASS: watch single-file storage failure keeps screen and counters unchanged")
        }

        // MARK: - Unit change with a pending log (matches watchConvertWeight)
        do {
            expect(WatchFlow.convertWeight(100, from: "kg", to: "lbs") == 220.5, "100 kg -> 220.5 lbs")
            expect(WatchFlow.convertWeight(220.5, from: "lbs", to: "kg") == 100.0, "220.5 lbs -> 100.0 kg")
            let stKg = WatchState(wid: "wu", unit: "kg", exi: 0, items: [
                WatchItem(u: "i1", name: "Bench", sets: [
                    WatchSet(u: "s1", t: "x", w: 60, r: 8),
                    WatchSet(u: "s2", t: "x", w: 60, r: 8)
                ])
            ])
            let afterLbsCmd = WatchFlow.apply(stKg, command: .log(src: "A", n: 1, wid: "wu", at: nowMs, unit: "lbs", item: "i1", set: "s1", w: 135, r: 8))
            expect(afterLbsCmd.items[0].sets[0].w == 61.2, "135 lbs pending log converts to 61.2 kg: got \(afterLbsCmd.items[0].sets[0].w)")
            expect(afterLbsCmd.items[0].sets[1].w == 61.2, "converted weight spreads to next undone work set")
            print("PASS: unit conversion with pending log")
        }

        // MARK: - Drop set in a superset counts as non-warm-up work set
        do {
            let a = WatchItem(u: "a", name: "Row", g: 0, ge: 1, sets: [
                WatchSet(u: "a1", t: "x", w: 50, r: 10),
                WatchSet(u: "a2", t: "d", w: 35, r: 10)
            ])
            let b = WatchItem(u: "b", name: "Fly", g: 0, ge: 1, sets: [
                WatchSet(u: "b1", t: "x", w: 12, r: 12)
            ])
            var s = WatchState(wid: "ssd", exi: 0, rest: WatchRestConfig(work: 90, warm: 60), items: [a, b])
            // Logging A1 advances to B1 (no rest)
            s = WatchFlow.apply(s, command: .log(src: "A", n: 1, wid: "ssd", at: nowMs, unit: "kg", item: "a", set: "a1", w: 50, r: 10))
            expect(s.exi == 1 && s.restEnd == nil, "superset A1 -> B1 no rest")
            // Logging B1 returns to A because A still has undone DROP set a2!
            s = WatchFlow.apply(s, command: .log(src: "A", n: 2, wid: "ssd", at: nowMs + 10_000, unit: "kg", item: "b", set: "b1", w: 12, r: 12))
            expect(s.exi == 0 && s.restEnd != nil, "superset B1 -> rest then A for undone drop set")
            // Logging drop set A2 completes the superset: normal rest, and the rating of A on the rest screen
            s = WatchFlow.apply(s, command: .log(src: "A", n: 3, wid: "ssd", at: nowMs + 110_000, unit: "kg", item: "a", set: "a2", w: 35, r: 10))
            expect(s.restEnd == nowMs + 110_000 + 90_000 && s.restRef == "a2", "final drop set of a superset starts the normal rest")
            if case .rest(_, let ref, let rate, _) = WatchFlow.screen(for: s, now: nowMs + 111_000) {
                expect(ref == "a2" && rate?.u == "a", "rest after a superset asks for the first item's rating")
            } else {
                fail("expected .rest with the rating of a after the superset's drop set")
            }
            print("PASS: drop set in superset")
        }

        // MARK: - Set screen draft rule (finding 11)
        do {
            var d = WatchFlow.SetDraft(shownWeight: 60, opts: [55, 60, 62.5, 65], reps: 8, unit: "kg")
            expect(d.weightIndex == 1 && d.reps == 8, "initial draft matches server")

            // Untouched fields follow server updates
            d.syncFromServer(shownWeight: 62.5, opts: [55, 60, 62.5, 65], reps: 10, unit: "kg")
            expect(d.weightIndex == 2 && d.reps == 10, "untouched fields follow server")

            // Touch weight only; server updates both w and r -> weight kept, reps follows
            d.touchWeight(index: 3) // 65
            d.syncFromServer(shownWeight: 55, opts: [55, 60, 62.5, 65], reps: 12, unit: "kg")
            expect(d.weightIndex == 3 && d.reps == 12, "touched weight kept while opts/unit unchanged; untouched reps follows")

            // Touch reps too; unit changes -> BOTH reset to new server values
            d.touchReps(6)
            d.syncFromServer(shownWeight: 135, opts: [125, 135, 145], reps: 8, unit: "lbs")
            expect(d.weightIndex == 1 && d.reps == 8 && !d.weightTouched && !d.repsTouched, "unit change resets touched fields")

            // Touch again; opts change with same unit -> resets to new server values
            d.touchWeight(index: 2)
            d.touchReps(5)
            d.syncFromServer(shownWeight: 130, opts: [120, 130, 140], reps: 9, unit: "lbs")
            expect(d.weightIndex == 1 && d.reps == 9 && !d.weightTouched && !d.repsTouched, "opts change resets touched fields")
            print("PASS: set screen draft rule")
        }

        // MARK: - Pure nudge schedule tests
        do {
            let seq = (0..<6).map { WatchFlow.nextNudgeDelay(afterIndex: $0) }
            expect(seq == [2, 5, 10, 20, 30, 30], "nudge schedule mismatch: \(seq)")
            expect(WatchFlow.shouldNudge(overlayEmpty: false, sessionRunning: true, reachable: true), "should nudge when pending, running, reachable")
            expect(!WatchFlow.shouldNudge(overlayEmpty: true, sessionRunning: true, reachable: true), "stop nudging when overlay catches up")
            expect(!WatchFlow.shouldNudge(overlayEmpty: false, sessionRunning: false, reachable: true), "do not nudge without active session")
            expect(!WatchFlow.shouldNudge(overlayEmpty: false, sessionRunning: true, reachable: false), "do not nudge when unreachable")
            print("PASS: pure nudge schedule and catch-up stop")
        }

        // MARK: - HealthQueueCore kcal tests
        do {
            let dir = root.appendingPathComponent("health-kcal", isDirectory: true)
            try! fm.createDirectory(at: dir, withIntermediateDirectories: true)

            // Old queue file without kcal still decodes
            let oldJSON = """
            {"pending":[{"cid":1000,"start":1000,"end":2000}],"savedCids":[],"lastError":null}
            """.data(using: .utf8)!
            try! oldJSON.write(to: dir.appendingPathComponent(HealthQueueCore.fileName))
            let kcalSuite = "gainpath.test.health-kcal.\(UUID().uuidString)"
            defer { UserDefaults().removePersistentDomain(forName: kcalSuite) }
            let kcalSwitch = HealthEnabledSwitch(suiteName: kcalSuite)
            let q = HealthQueueCore(baseDirectory: dir, now: { nowDate }, enabledSwitch: kcalSwitch)
            await q.setEnabled(true)
            let loaded = await q.nextPending()
            expect(loaded?.cid == 1000 && loaded?.kcal == nil, "old health-queue.json must decode with nil kcal")
            expect(await q.markSaved(cid: 1000), "markSaved old entry")

            // Valid kcal kept
            let s1 = nowMs - 300_000
            let e1 = nowMs - 10_000
            expect(await q.enqueue(cid: s1, start: s1, end: e1, kcal: 320.5, nowMs: nowMs) == .queued, "valid kcal queued")
            expect(await q.nextPending()?.kcal == 320.5, "valid kcal persisted")
            expect(await q.markSaved(cid: s1), "markSaved valid kcal")

            // Out-of-range / invalid kcal dropped, workout still queued
            let badValues: [Double] = [0, -10, 5001, .nan, .infinity]
            for (idx, bad) in badValues.enumerated() {
                let c = nowMs - Double(600_000 + idx * 10_000)
                expect(await q.enqueue(cid: c, start: c, end: c + 5_000, kcal: bad, nowMs: nowMs) == .queued, "bad kcal still queues workout")
                expect(await q.nextPending()?.kcal == nil, "bad kcal \(bad) must be dropped")
                expect(await q.markSaved(cid: c), "markSaved bad kcal \(idx)")
            }
            print("PASS: health queue kcal decode and sanitization")
        }

        // MARK: - Optional shared fixture check
        if let fixturePath = ProcessInfo.processInfo.environment["GP_WATCH_FIXTURE"],
           fm.fileExists(atPath: fixturePath) {
            // Written by `UPDATE_FIXTURES=1 npm run test:watch`: what the real js/watch.js did after each command.
            struct FixtureStep: Decodable {
                let state: WatchState
                let command: WatchCommand
                let stateAfter: WatchState? // null once the workout has finished
            }
            let data = try! Data(contentsOf: URL(fileURLWithPath: fixturePath))
            let flows = try! JSONDecoder().decode([String: [FixtureStep]].self, from: data)
            var bad: [String] = []
            for (name, steps) in flows.sorted(by: { $0.key < $1.key }) {
                for (idx, step) in steps.enumerated() {
                    guard let want = step.stateAfter else { continue }
                    let got = WatchFlow.apply(step.state, command: step.command)
                    let at = "\(name)[\(idx)] \(step.command.kind)"
                    if step.command.kind == "finish" { continue }
                    for (g, w) in zip(got.items, want.items) {
                        if g.feel != w.feel { bad.append("\(at): \(w.name) feel \(g.feel ?? "-") want \(w.feel ?? "-")") }
                        for (si, (gs, ws)) in zip(g.sets, w.sets).enumerated() {
                            if gs.done != ws.done || abs(gs.w - ws.w) > 0.001 || gs.r != ws.r {
                                bad.append("\(at): \(w.name) set \(si) \(gs.w)x\(gs.r) \(gs.done) want \(ws.w)x\(ws.r) \(ws.done)")
                            }
                            if step.command.kind == "first" && gs.u != ws.u {
                                bad.append("\(at): \(w.name) set \(si) id \(gs.u) want \(ws.u)")
                            }
                        }
                    }
                    if got.items.count != want.items.count { bad.append("\(at): item count") }
                    if got.exi != want.exi { bad.append("\(at): exi \(got.exi) want \(want.exi)") }
                    if got.restRef != want.restRef { bad.append("\(at): restRef \(got.restRef ?? "-") want \(want.restRef ?? "-")") }
                    if let ge = got.restEnd, let we = want.restEnd, abs(ge - we) > 1500 { bad.append("\(at): restEnd off by \((ge - we) / 1000) s") }
                    // Next exercise / rating screen must be the same once the rest is over.
                    let later = step.command.at + 3_600_000
                    func key(_ s: WatchState) -> String {
                        switch WatchFlow.screen(for: s, now: later) {
                        case .set(let i, let st): return "set \(i.u) \(st.u)"
                        case .hold(let i, let st): return "hold \(i.u) \(st.u)"
                        case .first(let i, _): return "first \(i.u)"
                        case .ask(let m): return "ask \(m.k)"
                        case .waitingPhone: return "waitingPhone"
                        case .rate(let i): return "rate \(i.u)"
                        case .overall: return "overall"
                        case .onPhone(let i): return "phone \(i?.u ?? "-")"
                        default: return "other"
                        }
                    }
                    if key(got) != key(want) { bad.append("\(at): screen \(key(got)) want \(key(want))") }
                }
            }
            bad.forEach { print("MISMATCH \($0)") }
            expect(bad.isEmpty, "\(bad.count) fixture mismatches")
            print("PASS: fixtures, \(flows.values.map(\.count).reduce(0, +)) real commands predicted the same")
        } else {
            print("SKIP: scripts/fixtures/watch-flow.json not present")
        }

        // MARK: - SwiftUI Pro fixes: 3, 4, 6, 9, 10, 11, 12
        do {
            // (3) Corrupt watch-store.json quarantined to watch-store.corrupt-<time>.json, new src, loadError raised
            let corruptStoreDir = root.appendingPathComponent("watch-store-corrupt", isDirectory: true)
            try! fm.createDirectory(at: corruptStoreDir, withIntermediateDirectories: true)
            let corruptFile = corruptStoreDir.appendingPathComponent("watch-store.json")
            try! "{corrupt".data(using: .utf8)!.write(to: corruptFile)
            let corruptOutbox = WatchOutbox(baseDirectory: corruptStoreDir, now: { nowDate })
            let corruptSnap = await corruptOutbox.load()
            expect(corruptSnap.loadError, "corrupt watch-store.json must raise loadError")
            expect(!corruptSnap.meta.src.isEmpty, "corrupt watch-store.json must generate a fresh src")
            let corruptDirEntries = try! fm.contentsOfDirectory(atPath: corruptStoreDir.path)
            expect(corruptDirEntries.contains(where: { $0.hasPrefix("watch-store.corrupt-") }), "corrupt watch-store.json must be quarantined: \(corruptDirEntries)")

            // (3) Unreadable watch-store.json (directory at file path) is retried without overwriting
            let readErrDir = root.appendingPathComponent("watch-store-read-err", isDirectory: true)
            let readErrPath = readErrDir.appendingPathComponent("watch-store.json")
            try! fm.createDirectory(at: readErrPath, withIntermediateDirectories: true)
            let readErrOutbox = WatchOutbox(baseDirectory: readErrDir, now: { nowDate })
            let readErrSnap = await readErrOutbox.load()
            expect(readErrSnap.loadError, "read error must raise loadError")
            var isDir: ObjCBool = false
            expect(fm.fileExists(atPath: readErrPath.path, isDirectory: &isDir) && isDir.boolValue, "read error must not overwrite existing path")
            let enqueueDuringErr = await readErrOutbox.enqueueCommand { @Sendable src, n, gen in
                WatchCommand.log(src: src, n: n, wid: "w", at: nowMs, unit: "kg", gen: gen, item: "i", set: "s", w: 10, r: 5)
            }
            if case .writeFailed = enqueueDuringErr {
                // expected
            } else {
                fail("enqueueCommand during read error must return .writeFailed")
            }

            // (4) Rest end reconciliation keyed by (wid, ref, until), <60s late alert once, skipped/extended/replaced never fire old
            let restState = WatchState(wid: "rw", exi: 0, restRef: "s1", restEnd: nowMs + 10_000, items: [
                WatchItem(u: "i1", name: "Bench", sets: [WatchSet(u: "s1", t: "x", w: 60, r: 8, done: true)])
            ])
            let rRunning = WatchFlow.reconcileRest(state: restState, now: nowMs + 5_000, lastAlerted: nil)
            expect(rRunning.active == WatchFlow.RestKey(wid: "rw", ref: "s1", until: nowMs + 10_000), "active rest key")
            expect(rRunning.alertKey == nil && rRunning.scheduleDelayMs == 5_000, "running rest schedules remaining delay")
            let rJustOver = WatchFlow.reconcileRest(state: restState, now: nowMs + 12_000, lastAlerted: nil)
            expect(rJustOver.alertKey == WatchFlow.RestKey(wid: "rw", ref: "s1", until: nowMs + 10_000) && rJustOver.expired, "expired <60s alerts once")
            let rRepeat = WatchFlow.reconcileRest(state: restState, now: nowMs + 15_000, lastAlerted: rJustOver.lastAlerted)
            expect(rRepeat.alertKey == nil && rRepeat.expired, "same rest key never alerts twice")
            let rTooLate = WatchFlow.reconcileRest(state: restState, now: nowMs + 75_000, lastAlerted: nil)
            expect(rTooLate.alertKey == nil && rTooLate.expired, "expired >=60s does not alert")
            var extendedRest = restState; extendedRest.restEnd = nowMs + 25_000
            let rExt = WatchFlow.reconcileRest(state: extendedRest, now: nowMs + 12_000, lastAlerted: rJustOver.lastAlerted)
            expect(rExt.active?.until == nowMs + 25_000 && rExt.alertKey == nil && rExt.scheduleDelayMs == 13_000, "extended rest reschedules new deadline")
            var skippedRest = restState; skippedRest.restEnd = nil; skippedRest.restRef = nil
            let rSkip = WatchFlow.reconcileRest(state: skippedRest, now: nowMs + 12_000, lastAlerted: nil)
            expect(rSkip.active == nil && rSkip.alertKey == nil && rSkip.scheduleDelayMs == nil, "skipped rest never alerts")

            // (6) Quick hold delta taps apply to latest persisted value; duplicate start while running is a no-op
            let quickDir = root.appendingPathComponent("watch-hold-delta", isDirectory: true)
            let quickOutbox = WatchOutbox(baseDirectory: quickDir, now: { nowDate })
            let startT = WatchFlow.applyHoldMutation(.start(wid: "hw", set: "h1", startedAt: nowMs, target: nil, weight: nil, unit: nil), to: nil)
            let dupStart = WatchFlow.applyHoldMutation(.start(wid: "hw", set: "h1", startedAt: nowMs + 5000, target: nil, weight: nil, unit: nil), to: startT)
            expect(dupStart?.startedAt == nowMs, "repeat start while running must keep original startedAt")
            _ = await quickOutbox.setHold(WatchHoldTimer(wid: "hw", set: "h1", startedAt: nil, secs: 30, bestAlerted: false))
            _ = await quickOutbox.updateHold { WatchFlow.applyHoldMutation(.deltaSecs(wid: "hw", set: "h1", delta: 1, weight: nil, unit: nil), to: $0) }
            guard case .saved(let afterTwoTaps) = await quickOutbox.updateHold({ WatchFlow.applyHoldMutation(.deltaSecs(wid: "hw", set: "h1", delta: 1, weight: nil, unit: nil), to: $0) }) else {
                fail("expected second deltaSecs to save")
            }
            expect(afterTwoTaps.hold?.secs == 32, "two +1 delta taps on 30s must yield 32s, got \(afterTwoTaps.hold?.secs ?? -1)")

            // (9) View identity includes wid; rest keyed by ref not deadline
            let dummyItem = WatchItem(u: "i1", name: "Bench", sets: [WatchSet(u: "s1", t: "x", w: 60, r: 8)])
            let setId1 = WatchFlow.screenIdentity(for: .set(item: dummyItem, set: dummyItem.sets[0]), wid: "w1")
            let setId2 = WatchFlow.screenIdentity(for: .set(item: dummyItem, set: dummyItem.sets[0]), wid: "w2")
            expect(setId1 != setId2, "set view identity must differ across workouts")
            let restId1 = WatchFlow.screenIdentity(for: .rest(until: 1000, ref: "s1", rate: nil, next: nil), wid: "w1")
            let restId2 = WatchFlow.screenIdentity(for: .rest(until: 16000, ref: "s1", rate: nil, next: nil), wid: "w1")
            let restIdOtherRef = WatchFlow.screenIdentity(for: .rest(until: 16000, ref: "s2", rate: nil, next: nil), wid: "w1")
            expect(restId1 == restId2, "rest identity must stay stable when deadline extends")
            expect(restId1 != restIdOtherRef, "rest identity must change when ref changes")
            expect(WatchFlow.screenIdentity(for: .overall, wid: "w1") != WatchFlow.screenIdentity(for: .overall, wid: "w2"), "overall identity must include wid")

            // (10) FirstWeightDraft & MachineBaseDraft track value & unit, untouched follows default
            var fwd = WatchFlow.FirstWeightDraft(def: 60, opts: [55, 60, 65], unit: "kg")
            fwd.sync(def: 65, opts: [55, 60, 65, 70], unit: "kg")
            expect(fwd.weight == 65 && fwd.index == 2, "untouched FirstWeightDraft must follow new default")
            fwd.select(index: 1) // 60 kg
            fwd.sync(def: 70, opts: [50, 55, 60, 65, 70], unit: "kg")
            expect(fwd.weight == 60 && fwd.index == 2, "touched FirstWeightDraft must stay on 60 kg by value, not index")
            fwd.sync(def: 155, opts: [125, 132.3, 145], unit: "lbs")
            expect(abs(fwd.weight - 132.3) < 0.1 && fwd.unit == "lbs", "touched FirstWeightDraft must convert weight across unit change")
            var mbd = WatchFlow.MachineBaseDraft(initial: 0, unit: "kg")
            mbd.set(20)
            mbd.sync(unit: "lbs")
            expect(mbd.value == 44 && mbd.unit == "lbs", "touched MachineBaseDraft must convert across unit change")

            // (11) unsupportedVersion persisted with lastSeq and cleared on supported state or reset
            let verDir = root.appendingPathComponent("watch-unsupported-persist", isDirectory: true)
            let verOutbox = WatchOutbox(baseDirectory: verDir, now: { nowDate })
            let badVerData = #"{"v":99,"wid":"wv","items":[]}"#.data(using: .utf8)!
            let badEnvRes = await verOutbox.applyEnvelope(WatchEnvelope(seq: 100, gen: 0, stateData: badVerData, ended: nil))
            expect(badEnvRes.accepted && badEnvRes.unsupportedVersion, "unsupported envelope accepted with warning")
            let verReloaded = await WatchOutbox(baseDirectory: verDir, now: { nowDate }).load()
            expect(verReloaded.meta.lastSeq == 100 && verReloaded.meta.unsupportedVersion, "unsupportedVersion must persist across relaunch with lastSeq")
            let goodStateData = try! JSONEncoder().encode(WatchState(wid: "wv", unit: "kg", items: [dummyItem]))
            let goodEnvRes = await verOutbox.applyEnvelope(WatchEnvelope(seq: 101, gen: 0, stateData: goodStateData, ended: nil))
            expect(goodEnvRes.accepted && !goodEnvRes.unsupportedVersion && !goodEnvRes.snapshot.meta.unsupportedVersion, "supported state clears unsupportedVersion")

            // (12) markDelivered returns .writeFailed on persistence error; backoff schedule 2, 5, 15, 60
            let backoffSeq = (0..<5).map { WatchFlow.nextOutboxBackoff(attempt: $0) }
            expect(backoffSeq == [2, 5, 15, 60, 60], "outbox backoff schedule mismatch: \(backoffSeq)")
            let rmDir = root.appendingPathComponent("watch-rm-fail", isDirectory: true)
            let rmOutbox = WatchOutbox(baseDirectory: rmDir, now: { nowDate })
            guard case .saved(let rmCmd, _) = await rmOutbox.enqueueCommand(make: { @Sendable src, n, gen in
                WatchCommand.log(src: src, n: n, wid: "wr", at: nowMs, unit: "kg", gen: gen, item: "i1", set: "s1", w: 60, r: 8)
            }) else { fail("expected rmCmd to save") }
            try! fm.removeItem(at: rmDir)
            try! Data("block".utf8).write(to: rmDir)
            if case .writeFailed(let rem) = await rmOutbox.markDelivered(id: rmCmd.id) {
                expect(rem == 1, "failed markDelivered must report unchanged remaining count")
            } else {
                fail("expected .writeFailed when markDelivered cannot persist")
            }
            print("PASS: SwiftUI Pro fixes (3, 4, 6, 9, 10, 11, 12)")
        }

        // MARK: - S2 fixes (3, 4, 5, 6, 7)
        do {
            // (S2-3) Missing file creates fresh store with loaded == true and no loadError
            let missingDir = root.appendingPathComponent("s2-missing-store", isDirectory: true)
            try! fm.createDirectory(at: missingDir, withIntermediateDirectories: true)
            let missingOutbox = WatchOutbox(baseDirectory: missingDir, now: { nowDate })
            let missingSnap = await missingOutbox.load()
            expect(missingSnap.loaded && !missingSnap.loadError && !missingSnap.meta.src.isEmpty, "confirmed missing file starts fresh store")

            // (S2-3) Corrupt file that cannot be moved aside writes nothing, keeps loaded == false, raises loadError
            let lockedDir = root.appendingPathComponent("s2-corrupt-locked", isDirectory: true)
            try! fm.createDirectory(at: lockedDir, withIntermediateDirectories: true)
            let lockedFile = lockedDir.appendingPathComponent("watch-store.json")
            let rawCorrupt = "{not-json".data(using: .utf8)!
            try! rawCorrupt.write(to: lockedFile)
            try! fm.setAttributes([.posixPermissions: 0o555], ofItemAtPath: lockedDir.path)
            defer { try? fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: lockedDir.path) }
            let lockedOutbox = WatchOutbox(baseDirectory: lockedDir, now: { nowDate })
            let lockedSnap = await lockedOutbox.load()
            expect(!lockedSnap.loaded && lockedSnap.loadError, "unmovable corrupt file must stay unloaded and raise loadError")
            let stillCorrupt = try! Data(contentsOf: lockedFile)
            expect(stillCorrupt == rawCorrupt, "unmovable corrupt file must not be overwritten")

            // (S2-4) TrackedRest alerts once when phone clears a naturally ended rest (or within 1.5s), stays silent when skipped
            let activeState = WatchState(wid: "rw", exi: 0, restRef: "s1", restEnd: nowMs + 10_000, items: [
                WatchItem(u: "i1", name: "Bench", sets: [WatchSet(u: "s1", t: "x", w: 60, r: 8, done: true)])
            ])
            let clearedState = WatchState(wid: "rw", exi: 0, restRef: nil, restEnd: nil, items: [
                WatchItem(u: "i1", name: "Bench", sets: [WatchSet(u: "s1", t: "x", w: 60, r: 8, done: true)])
            ])
            let tStart = WatchFlow.reconcileTrackedRest(state: activeState, now: nowMs, tracked: nil, lastAlerted: nil)
            expect(tStart.tracked == WatchFlow.TrackedRest(wid: "rw", ref: "s1", until: nowMs + 10_000), "starts tracking active rest")
            // Cleared after deadline passed -> alerts once
            let tAfterPass = WatchFlow.reconcileTrackedRest(state: clearedState, now: nowMs + 10_500, tracked: tStart.tracked, lastAlerted: nil)
            expect(tAfterPass.alertKey == tStart.tracked?.key && tAfterPass.tracked == nil, "cleared rest after deadline must alert once")
            // Cleared within 1.5 s before deadline -> alerts once
            let tGrace = WatchFlow.reconcileTrackedRest(state: clearedState, now: nowMs + 9_000, tracked: tStart.tracked, lastAlerted: nil)
            expect(tGrace.alertKey == tStart.tracked?.key, "cleared rest within 1.5 s grace must alert once")
            // Cleared >1.5 s before deadline (skipped on phone) -> silent
            let tPhoneSkip = WatchFlow.reconcileTrackedRest(state: clearedState, now: nowMs + 5_000, tracked: tStart.tracked, lastAlerted: nil)
            expect(tPhoneSkip.alertKey == nil && tPhoneSkip.tracked == nil, "rest skipped early on phone must stay silent")
            // Skipped on watch -> silent even after deadline
            var watchSkipped = tStart.tracked!
            watchSkipped.skippedByWatch = true
            let tWatchSkip = WatchFlow.reconcileTrackedRest(state: clearedState, now: nowMs + 10_500, tracked: watchSkipped, lastAlerted: nil)
            expect(tWatchSkip.alertKey == nil && tWatchSkip.tracked == nil, "rest skipped on watch must stay silent")
            // Already alerted -> silent
            var alreadyAlerted = tStart.tracked!
            alreadyAlerted.alerted = true
            let tDupAlert = WatchFlow.reconcileTrackedRest(state: clearedState, now: nowMs + 10_500, tracked: alreadyAlerted, lastAlerted: alreadyAlerted.key)
            expect(tDupAlert.alertKey == nil && tDupAlert.tracked == nil, "already alerted rest must stay silent")

            // (S2-5) Unknown load state keeps recovered HealthKit session; loaded empty discards
            let readErrDir2 = root.appendingPathComponent("s2-read-err-loaded", isDirectory: true)
            let readErrPath2 = readErrDir2.appendingPathComponent("watch-store.json")
            try! fm.createDirectory(at: readErrPath2, withIntermediateDirectories: true)
            let readErrSnap2 = await WatchOutbox(baseDirectory: readErrDir2, now: { nowDate }).load()
            expect(!readErrSnap2.loaded && readErrSnap2.loadError, "read error snapshot must report loaded == false")
            expect(WatchFlow.shouldKeepRecoveredSession(loadState: .unknown, wid: nil, endedWid: nil, finished: false), "unknown load state must keep recovered session")
            expect(!WatchFlow.shouldKeepRecoveredSession(loadState: .loaded, wid: nil, endedWid: nil, finished: false), "loaded empty state discards recovered session")
            expect(!WatchFlow.shouldKeepRecoveredSession(loadState: .loaded, wid: "w1", endedWid: "w1", finished: false), "loaded ended workout discards recovered session")
            expect(!WatchFlow.shouldKeepRecoveredSession(loadState: .loaded, wid: "w1", endedWid: nil, finished: true), "loaded finished workout discards recovered session")
            expect(WatchFlow.shouldKeepRecoveredSession(loadState: .loaded, wid: "w1", endedWid: nil, finished: false), "loaded active workout keeps recovered session")

            // (S2-6) Crown edits compare against last SENT value, not rendered value
            var lastSent: Int? = 30
            let edit1 = WatchFlow.crownHoldEdit(newValue: 31, lastSent: lastSent)
            expect(edit1 == 31, "first crown edit to 31 must send 31")
            lastSent = edit1
            let editBack = WatchFlow.crownHoldEdit(newValue: 30, lastSent: lastSent)
            expect(editBack == 30, "crown edit back to 30 while rendered is still 30 must send 30")
            lastSent = editBack
            expect(WatchFlow.crownHoldEdit(newValue: 30, lastSent: lastSent) == nil, "duplicate crown edit matching lastSent is skipped")

            // (S2-7) FirstWeightDraft keeps chosen weight when payload has exact key, moves to nearest otherwise
            var fwExact = WatchFlow.FirstWeightDraft(def: 60, opts: [50, 55, 60, 65], unit: "kg")
            fwExact.select(index: 2) // 60 kg
            fwExact.sync(def: 55, opts: [50, 55, 65], unit: "kg", availableSetKeys: ["50", "55", "60", "65"])
            expect(fwExact.weight == 60 && fwExact.options == [50, 55, 60, 65], "first weight with exact key stays selected")
            var fwNearest = WatchFlow.FirstWeightDraft(def: 60, opts: [50, 55, 60, 65], unit: "kg")
            fwNearest.select(index: 2) // 60 kg
            fwNearest.sync(def: 55, opts: [50, 55, 62, 70], unit: "kg", availableSetKeys: ["50", "55", "62", "70"])
            expect(fwNearest.weight == 62 && fwNearest.options == [50, 55, 62, 70], "first weight missing from payload moves visibly to nearest option")

            // (S2-7) Unit round-trips convert from original chosen value and unit
            var fwRound = WatchFlow.FirstWeightDraft(def: 62.5, opts: [60, 62.5, 65], unit: "kg")
            fwRound.select(index: 1) // 62.5 kg
            fwRound.sync(def: 135, opts: [130, 137.8, 145], unit: "lbs", availableSetKeys: ["130", "137.8", "145"])
            expect(fwRound.weight == 137.8, "62.5 kg converts to 137.8 lbs")
            fwRound.sync(def: 60, opts: [60, 62.5, 65], unit: "kg", availableSetKeys: ["60", "62.5", "65"])
            expect(fwRound.weight == 62.5, "round-trip kg->lbs->kg returns exact original 62.5 kg")

            var mbRound = WatchFlow.MachineBaseDraft(initial: 0, unit: "lbs")
            mbRound.set(45)
            mbRound.sync(unit: "kg")
            expect(mbRound.value == 20, "45 lbs converts to 20 kg")
            mbRound.sync(unit: "lbs")
            expect(mbRound.value == 45, "round-trip lbs->kg->lbs returns exact original 45 lbs (not 44)")
            print("PASS: S2 fixes (3, 4, 5, 6, 7)")
        }

        // MARK: - S3 fixes (1, 2, 3)
        do {
            // (S3-1a) Pending +15 s / Skip edit keeps edited deadline against older snapshot
            let oldSnapshot = WatchState(wid: "rw", exi: 0, restRef: "s1", restEnd: nowMs + 10_000, items: [
                WatchItem(u: "i1", name: "Bench", sets: [WatchSet(u: "s1", t: "x", w: 60, r: 8, done: true)])
            ])
            let pendingPlus15 = WatchFlow.TrackedRest(
                wid: "rw",
                ref: "s1",
                until: nowMs + 25_000,
                alerted: false,
                skippedByWatch: false,
                pendingEdit: true
            )
            let rKeepEdit = WatchFlow.reconcileTrackedRest(state: oldSnapshot, now: nowMs + 12_000, tracked: pendingPlus15, lastAlerted: nil)
            expect(rKeepEdit.tracked?.until == nowMs + 25_000 && rKeepEdit.tracked?.pendingEdit == true, "pending +15s edit must keep edited deadline against older snapshot")
            expect(rKeepEdit.alertKey == nil && rKeepEdit.scheduleDelayMs == 13_000, "pending +15s edit must schedule delay from edited deadline")

            let emptySnapshot = WatchState(wid: "rw", exi: 0, restRef: nil, restEnd: nil, items: [
                WatchItem(u: "i1", name: "Bench", sets: [WatchSet(u: "s1", t: "x", w: 60, r: 8, done: true)])
            ])
            let rKeepEditMissing = WatchFlow.reconcileTrackedRest(state: emptySnapshot, now: nowMs + 12_000, tracked: pendingPlus15, lastAlerted: nil)
            expect(rKeepEditMissing.tracked?.until == nowMs + 25_000 && rKeepEditMissing.alertKey == nil, "pending +15s edit must survive missing-rest older snapshot")

            let pendingSkip = WatchFlow.TrackedRest(
                wid: "rw",
                ref: "s1",
                until: nowMs + 10_000,
                alerted: false,
                skippedByWatch: true,
                pendingEdit: true
            )
            let rKeepSkip = WatchFlow.reconcileTrackedRest(state: oldSnapshot, now: nowMs + 12_000, tracked: pendingSkip, lastAlerted: nil)
            expect(rKeepSkip.tracked?.skippedByWatch == true && rKeepSkip.alertKey == nil, "pending skip must stay silent against older snapshot")

            // (S3-1b) New rest while previous expired unalerted <60 s ago alerts once for old rest, then tracks new one
            let oldRest = WatchFlow.TrackedRest(wid: "rw", ref: "s1", until: nowMs + 10_000, alerted: false, skippedByWatch: false)
            let newRestState = WatchState(wid: "rw", exi: 0, restRef: "s2", restEnd: nowMs + 75_000, items: [
                WatchItem(u: "i1", name: "Bench", sets: [
                    WatchSet(u: "s1", t: "x", w: 60, r: 8, done: true),
                    WatchSet(u: "s2", t: "x", w: 60, r: 8, done: true)
                ])
            ])
            let rNewAfterOld = WatchFlow.reconcileTrackedRest(state: newRestState, now: nowMs + 15_000, tracked: oldRest, lastAlerted: nil)
            expect(rNewAfterOld.alertKey == oldRest.key, "new rest arriving after unalerted old rest (<60 s) must alert once for old rest first")
            expect(rNewAfterOld.lastAlerted == oldRest.key, "lastAlerted must record old rest key")
            expect(rNewAfterOld.tracked?.ref == "s2" && rNewAfterOld.tracked?.until == nowMs + 75_000, "must track new rest after alerting old one")
            expect(rNewAfterOld.scheduleDelayMs == 60_000, "must schedule timer for new rest even when alerting old rest")

            // (S3-1c) Old rest expired >=60 s ago stays silent when new rest arrives
            let rNewAfterLate = WatchFlow.reconcileTrackedRest(state: newRestState, now: nowMs + 70_000, tracked: oldRest, lastAlerted: nil)
            expect(rNewAfterLate.alertKey == nil && rNewAfterLate.tracked?.ref == "s2", "old rest >=60 s overdue must not alert when new rest arrives")

            // (S3-2) Recovery baseline captured AFTER load (first or retry), never from pre-load defaults
            var recBaseline: WatchFlow.RecoveryBaseline? = nil
            expect(WatchFlow.evaluateRecoveryKeep(loadState: .unknown, wid: nil, endedWid: nil, finished: false, gen: 0, baseline: &recBaseline), "unknown load keeps session")
            expect(recBaseline == nil, "unknown load must not fix recovery baseline")
            // Retry finishes loading real clock-based gen and wid "w1"
            let loadedGen: Int64 = 1_800_000_000_000
            expect(WatchFlow.evaluateRecoveryKeep(loadState: .loaded, wid: "w1", endedWid: nil, finished: false, gen: loadedGen, baseline: &recBaseline), "loaded active workout after retry must be kept")
            expect(recBaseline == WatchFlow.RecoveryBaseline(wid: "w1", gen: loadedGen), "baseline must be captured from loaded state after retry")
            expect(!WatchFlow.evaluateRecoveryKeep(loadState: .loaded, wid: "w1", endedWid: nil, finished: false, gen: loadedGen + 1, baseline: &recBaseline), "gen change after loaded baseline discards session")
            expect(!WatchFlow.evaluateRecoveryKeep(loadState: .loaded, wid: "w2", endedWid: nil, finished: false, gen: loadedGen, baseline: &recBaseline), "wid change after loaded baseline discards session")

            // (S3-3) First weight Save carries shown set list; wire command stays first {item,w}; refresh can't substitute another weight
            let shownFirst = WatchFirstSetup(
                def: 60,
                opts: [60, 65],
                sets: [
                    "60": [WatchFirstSetTuple(t: "x", w: 60, r: 12), WatchFirstSetTuple(t: "x", w: 62.5, r: 10)],
                    "65": [WatchFirstSetTuple(t: "x", w: 65, r: 12), WatchFirstSetTuple(t: "x", w: 67.5, r: 10)]
                ]
            )
            let shownTuples = WatchFlow.firstSets(from: shownFirst, weight: 60)
            let firstCmd = WatchCommand.first(
                src: "A",
                n: 1,
                wid: "fws",
                at: nowMs,
                unit: "kg",
                item: "fw",
                w: 60,
                localFirstSets: shownTuples
            )
            let wireDict = firstCmd.toDictionary()
            expect(wireDict["kind"] as? String == "first" && wireDict["w"] as? Double == 60 && wireDict["sets"] == nil && wireDict["localFirstSets"] == nil, "first wire command must stay first {item,w} with shown weight only")
            let wireJSON = String(data: try! JSONEncoder().encode(firstCmd), encoding: .utf8)!
            expect(!wireJSON.contains("localFirstSets"), "first command JSON must not encode localFirstSets")
            // Refresh removes "60" and leaves only "65" in first.sets before reducer runs
            let refreshedFirst = WatchFirstSetup(
                def: 65,
                opts: [65],
                sets: ["65": [WatchFirstSetTuple(t: "x", w: 65, r: 12), WatchFirstSetTuple(t: "x", w: 67.5, r: 10)]]
            )
            let refreshedState = WatchState(wid: "fws", unit: "kg", exi: 0, items: [
                WatchItem(u: "fw", name: "Bench", setup: true, first: refreshedFirst, sets: [
                    WatchSet(u: "fw-x1", t: "x", w: 65, r: 12),
                    WatchSet(u: "fw-x2", t: "x", w: 67.5, r: 10)
                ])
            ])
            let afterRefreshedFirst = WatchFlow.apply(refreshedState, command: firstCmd)
            expect(afterRefreshedFirst.items[0].sets.map(\.w) == [60, 62.5], "reducer must use the set list carried by Save, not refreshed payload: got \(afterRefreshedFirst.items[0].sets.map(\.w))")
            expect(!afterRefreshedFirst.items[0].setup && afterRefreshedFirst.items[0].first == nil, "first clears setup and first")
            print("PASS: S3 fixes (1, 2, 3)")
        }

        // MARK: - Mobility (noRate) skips rating
        do {
            let mobJSON = """
            {"v":2,"wid":"wm1","rev":1,"startedAt":1000,"unit":"kg","exi":0,"block":null,"restRef":null,"restEnd":null,"restTotal":null,"pending":false,"health":false,"done":{"src":"s1","n":0},"ask":[],"rest":{"work":60,"warm":40},"str":{},"items":[{"u":"m1","name":"Cat-camel","phoneOnly":false,"hold":false,"best":null,"bw":true,"pyr":false,"setup":false,"first":null,"base":0,"feel":null,"asked":false,"noRate":true,"opts":[],"sets":[{"u":"m1-x1","t":"x","w":0,"r":10,"done":false}]}]}
            """.data(using: .utf8)!
            guard case .ok(let mobState) = WatchState.decode(from: mobJSON) else {
                fail("expected .ok for noRate mobility state")
            }
            expect(mobState.items[0].noRate == true, "noRate must decode as true")
            let afterMob = WatchFlow.apply(mobState, command: .log(src: "A", n: 1, wid: "wm1", at: nowMs, unit: "kg", item: "m1", set: "m1-x1", w: 0, r: 10))
            if case .rest(_, _, let rateItem, _) = WatchFlow.screen(for: afterMob, now: nowMs + 1000) {
                expect(rateItem == nil, "noRate item must not prompt for rating during rest")
            } else { fail("expected .rest with nil rateItem for noRate") }
            expect(WatchFlow.screen(for: afterMob, now: nowMs + 61_000) == .overall, "noRate item after rest goes straight to overall")
            print("PASS: mobility noRate skips rating")
        }

        // MARK: - Superset warm-up rule (2 and 3 items, unequal warm-ups, first without warm-up)
        do {
            // 2 items with equal warm-ups: A(w1,x1) + B(w1,x1) + C(x1)
            let a2 = WatchItem(u: "a", name: "Bench", g: 0, ge: 1, sets: [
                WatchSet(u: "a-w1", t: "w", w: 40, r: 8),
                WatchSet(u: "a-x1", t: "x", w: 60, r: 8)
            ])
            let b2 = WatchItem(u: "b", name: "Row", g: 0, ge: 1, sets: [
                WatchSet(u: "b-w1", t: "w", w: 30, r: 8),
                WatchSet(u: "b-x1", t: "x", w: 50, r: 8)
            ])
            let c2 = WatchItem(u: "c", name: "Curl", sets: [WatchSet(u: "c-x1", t: "x", w: 12, r: 10)])
            var s2 = WatchState(wid: "ssw2", exi: 0, rest: WatchRestConfig(work: 90, warm: 45), items: [a2, b2, c2])
            // Rule 1: A-w1 -> B-w1 with NO rest
            s2 = WatchFlow.apply(s2, command: .log(src: "A", n: 1, wid: "ssw2", at: nowMs, unit: "kg", item: "a", set: "a-w1", w: 40, r: 8))
            expect(s2.exi == 1 && s2.restEnd == nil, "2-item superset A-w1 -> B-w1 no rest")
            // Rule 3: B-w1 -> warm rest, then fewest done non-warm-up (tie -> index 0 = A)
            s2 = WatchFlow.apply(s2, command: .log(src: "A", n: 2, wid: "ssw2", at: nowMs + 5_000, unit: "kg", item: "b", set: "b-w1", w: 30, r: 8))
            expect(s2.exi == 0 && s2.restEnd == nowMs + 5_000 + 45_000, "2-item superset B-w1 -> warm rest then A")

            // 3 items, unequal warm-ups, first item WITHOUT warm-ups: A(x1,x2), B(w1,w2,x1), C(w1,x1)
            let a3 = WatchItem(u: "a", name: "A", g: 0, ge: 2, sets: [
                WatchSet(u: "a-x1", t: "x", w: 60, r: 8),
                WatchSet(u: "a-x2", t: "x", w: 60, r: 8)
            ])
            let b3 = WatchItem(u: "b", name: "B", g: 0, ge: 2, sets: [
                WatchSet(u: "b-w1", t: "w", w: 20, r: 10),
                WatchSet(u: "b-w2", t: "w", w: 30, r: 6),
                WatchSet(u: "b-x1", t: "x", w: 40, r: 8)
            ])
            let c3 = WatchItem(u: "c", name: "C", g: 0, ge: 2, sets: [
                WatchSet(u: "c-w1", t: "w", w: 10, r: 10),
                WatchSet(u: "c-x1", t: "x", w: 20, r: 10)
            ])
            var s3 = WatchState(wid: "ssw3", exi: 1, rest: WatchRestConfig(work: 90, warm: 40), items: [a3, b3, c3])
            // B-w1 -> Rule 1: C has undone warm-up (c-w1), no rest
            s3 = WatchFlow.apply(s3, command: .log(src: "A", n: 1, wid: "ssw3", at: nowMs, unit: "kg", item: "b", set: "b-w1", w: 20, r: 10))
            expect(s3.exi == 2 && s3.restEnd == nil, "3-item B-w1 -> C-w1 no rest")
            // C-w1 -> Rule 2: wrap to first item with undone warm-up = B (b-w2), warm rest
            s3 = WatchFlow.apply(s3, command: .log(src: "A", n: 2, wid: "ssw3", at: nowMs + 10_000, unit: "kg", item: "c", set: "c-w1", w: 10, r: 10))
            expect(s3.exi == 1 && s3.restEnd == nowMs + 10_000 + 40_000, "3-item C-w1 -> warm rest then B-w2")
            if case .rest(_, _, _, let next) = WatchFlow.screen(for: s3, now: nowMs + 11_000) {
                expect(next == .set(itemName: "B", setNumber: 2, totalSets: 3, isWarmup: true), "rest next target must point to B warm-up set 2, got \(String(describing: next))")
            } else {
                fail("expected .rest after C-w1")
            }
            // Pretend A already has 1 done work set and C has 0 done work sets -> Rule 3 picks C? Wait: tie between B(0) and C(0) picks B (lowest index)!
            s3.items[0].sets[0].done = true
            s3 = WatchFlow.apply(s3, command: .log(src: "A", n: 3, wid: "ssw3", at: nowMs + 60_000, unit: "kg", item: "b", set: "b-w2", w: 30, r: 6))
            expect(s3.exi == 1 && s3.restEnd == nowMs + 60_000 + 40_000, "3-item B-w2 -> warm rest then fewest done work (B ties C at 0, lower index wins)")

            // Rule 4: only warm-up left in the group -> finished group behavior
            var s4 = WatchState(wid: "ssw4", exi: 0, rest: WatchRestConfig(work: 90, warm: 45), items: [
                WatchItem(u: "a", name: "A", g: 0, ge: 1, sets: [WatchSet(u: "a-w1", t: "w", w: 20, r: 10)]),
                WatchItem(u: "b", name: "B", g: 0, ge: 1, sets: [WatchSet(u: "b-x1", t: "x", w: 40, r: 8, done: true)])
            ])
            s4 = WatchFlow.apply(s4, command: .log(src: "A", n: 1, wid: "ssw4", at: nowMs, unit: "kg", item: "a", set: "a-w1", w: 20, r: 10))
            expect(s4.restEnd == nowMs + 90_000, "warm-up completing group with nothing left uses finished-group rest")
            var s5 = WatchState(wid: "ssw5", exi: 1, rest: WatchRestConfig(work: 90, warm: 45), items: [
                WatchItem(u: "a", name: "A", g: 0, ge: 1, sets: [WatchSet(u: "a-w1", t: "w", w: 20, r: 10), WatchSet(u: "a-x1", t: "x", w: 40, r: 8, done: true), WatchSet(u: "a-x2", t: "x", w: 40, r: 8)]),
                WatchItem(u: "b", name: "B", g: 0, ge: 1, sets: [WatchSet(u: "b-w1", t: "w", w: 20, r: 10), WatchSet(u: "b-x1", t: "x", w: 40, r: 8)])
            ])
            s5 = WatchFlow.apply(s5, command: .log(src: "A", n: 1, wid: "ssw5", at: nowMs, unit: "kg", item: "b", set: "b-w1", w: 20, r: 10))
            expect(s5.exi == 1 && s5.restEnd == nowMs + 45_000, "a warm-up passed over in A is not offered again: B has fewer work sets done")
            print("PASS: superset warm-up rules (2 and 3 items, unequal, first without warm-up, rule 4)")
        }

        // MARK: - Outbox receipt by state.done.n in applyEnvelope
        do {
            let stDone = WatchState(wid: "wr1", unit: "kg", exi: 0, done: WatchDone(src: "srcA", n: 2), items: [
                WatchItem(u: "i1", name: "Bench", sets: [WatchSet(u: "s1", t: "x", w: 60, r: 8)])
            ])
            let stOtherSrc = WatchState(wid: "wr1", unit: "kg", exi: 0, done: WatchDone(src: "srcB", n: 99), items: [
                WatchItem(u: "i1", name: "Bench", sets: [WatchSet(u: "s1", t: "x", w: 60, r: 8)])
            ])
            var disk = WatchDiskStore(
                meta: WatchMeta(src: "srcA", lastN: 3, lastSeq: 10, gen: 0),
                outbox: [
                    WatchCommand.log(id: "c1", src: "srcA", n: 1, wid: "wr1", at: nowMs, unit: "kg", item: "i1", set: "s1", w: 60, r: 8),
                    WatchCommand.log(id: "c2", src: "srcA", n: 2, wid: "wr1", at: nowMs, unit: "kg", item: "i1", set: "s1", w: 60, r: 8),
                    WatchCommand.log(id: "c3", src: "srcA", n: 3, wid: "wr1", at: nowMs, unit: "kg", item: "i1", set: "s1", w: 60, r: 8)
                ]
            )
            let rOther = WatchFlow.applyEnvelope(WatchEnvelope(seq: 11, gen: 0, stateData: try! JSONEncoder().encode(stOtherSrc), ended: nil), to: disk)
            expect(rOther.accepted && rOther.store.outbox.map(\.id) == ["c1", "c2", "c3"], "receipt from different src must not trim outbox")
            disk = rOther.store
            let rSame = WatchFlow.applyEnvelope(WatchEnvelope(seq: 12, gen: 0, stateData: try! JSONEncoder().encode(stDone), ended: nil), to: disk)
            expect(rSame.accepted && rSame.store.outbox.map(\.id) == ["c3"], "state.done.n must remove outbox commands with n <= done.n in same atomic write")
            var fin = WatchDiskStore(meta: WatchMeta(src: "srcA", lastN: 2, lastSeq: 10, gen: 0), state: stDone, outbox: [
                WatchCommand.log(id: "l1", src: "srcA", n: 1, wid: "wr1", at: nowMs, unit: "kg", item: "i1", set: "s1", w: 60, r: 8),
                WatchCommand.finish(id: "f1", src: "srcA", n: 2, wid: "wr1", at: nowMs, unit: "kg", feel: "good")
            ])
            fin = WatchFlow.applyEnvelope(WatchEnvelope(seq: 11, gen: 0, stateData: nil, ended: WatchEnded(wid: "wr1", how: "saved")), to: fin).store
            expect(fin.outbox.map(\.id) == ["l1"], "a saved workout is the receipt for Finish, not for a set still waiting")
            print("PASS: outbox receipt by state.done.n")
        }

        // MARK: - WatchInboxCore removed-id memory, old file loading, and batch append
        do {
            // Load old watch-meta.json without removedIds
            let oldMetaDir = root.appendingPathComponent("inbox-old-meta", isDirectory: true)
            try! fm.createDirectory(at: oldMetaDir, withIntermediateDirectories: true)
            try! #"{"seq":100,"gen":50}"#.data(using: .utf8)!.write(to: oldMetaDir.appendingPathComponent(WatchInboxCore.metaFileName))
            try! #"[{"id":"old1","json":"{\"id\":\"old1\"}"}]"#.data(using: .utf8)!.write(to: oldMetaDir.appendingPathComponent(WatchInboxCore.fileName))
            let oldInbox = WatchInboxCore(baseDirectory: oldMetaDir, now: { nowDate })
            expect(await oldInbox.currentGen() == 50, "old watch-meta.json loads gen")
            expect(await oldInbox.list().map(\.id) == ["old1"], "old watch-inbox.json loads entries")
            expect(await oldInbox.remove(ids: ["old1"]), "remove old1")
            expect(await oldInbox.append(id: "old1", json: #"{"id":"old1"}"#, gen: 50) == .duplicate, "removed id answered .duplicate")

            // Reload from disk -> removedIds persists
            let reloadedInbox = WatchInboxCore(baseDirectory: oldMetaDir, now: { nowDate })
            expect(await reloadedInbox.append(id: "old1", json: #"{"id":"old1"}"#, gen: 50) == .duplicate, "removed id survives restart")

            // Erase clears removedIds
            expect(await reloadedInbox.eraseAll().ok, "eraseAll ok")
            expect(await reloadedInbox.removedIdList().isEmpty, "eraseAll clears removedIds")
            expect(await reloadedInbox.append(id: "old1", json: #"{"id":"old1"}"#, gen: 50) == .appended, "after eraseAll id is accepted again")

            // Cap at 200 removed IDs
            let capDir = root.appendingPathComponent("inbox-cap-removed", isDirectory: true)
            let capInbox = WatchInboxCore(baseDirectory: capDir, now: { nowDate })
            var allIds: [String] = []
            for i in 1...210 {
                let id = "rm-\(i)"
                allIds.append(id)
                _ = await capInbox.append(id: id, json: #"{"id":"\#(id)"}"#)
            }
            expect(await capInbox.remove(ids: allIds), "remove 210 ids")
            let kept = await capInbox.removedIdList()
            expect(kept.count == 200 && kept.first == "rm-11" && kept.last == "rm-210", "removedIds capped at last 200: count=\(kept.count)")

            // Batch append order and stop-at-failure (.full)
            let batchDir = root.appendingPathComponent("inbox-batch", isDirectory: true)
            let batchInbox = WatchInboxCore(baseDirectory: batchDir, now: { nowDate })
            for i in 1...499 {
                let id = "fill-\(i)"
                _ = await batchInbox.append(id: id, json: #"{"id":"\#(id)"}"#)
            }
            let bRes = await batchInbox.appendBatch([
                (id: "b1", json: #"{"id":"b1"}"#, gen: nil),
                (id: "b2", json: #"{"id":"b2"}"#, gen: nil),
                (id: "b3", json: #"{"id":"b3"}"#, gen: nil)
            ])
            expect(bRes.appended == 1 && bRes.stopped && bRes.results == [.appended, .full], "batch must append in order and stop at first .full: \(bRes)")
            let listAfterBatch = await batchInbox.list()
            expect(listAfterBatch.last?.id == "b1" && listAfterBatch.count == 500, "only b1 added before stop")
            print("PASS: inbox removed-id memory, old file load, batch order & stop-at-failure")
        }

        // MARK: - WatchOutboxSender: timeout -> retry, late reply counts, order kept
        do {
            actor FakeQueue {
                var items: [WatchCommand]
                var delivered: [String] = []
                var sent: [String] = []
                var backoffDelays: [Double] = []
                var callCount = 0
                var holdReply: (@Sendable (Bool) -> Void)?

                init(_ items: [WatchCommand]) {
                    self.items = items
                }
                func peek() -> WatchCommand? { items.first }
                func mark(_ id: String) -> Bool {
                    delivered.append(id)
                    items.removeAll { $0.id == id }
                    return true
                }
                func recordSend(_ id: String, hold: (@Sendable (Bool) -> Void)? = nil) -> Int {
                    sent.append(id)
                    callCount += 1
                    if let hold { holdReply = hold }
                    return callCount
                }
                func popHeldReply() -> (@Sendable (Bool) -> Void)? {
                    let h = holdReply
                    holdReply = nil
                    return h
                }
                func recordBackoff(_ d: Double) { backoffDelays.append(d) }
            }

            let c1 = WatchCommand.log(id: "s1", src: "A", n: 1, wid: "w", at: nowMs, unit: "kg", item: "i", set: "1", w: 60, r: 8)
            let c2 = WatchCommand.log(id: "s2", src: "A", n: 2, wid: "w", at: nowMs, unit: "kg", item: "i", set: "2", w: 60, r: 8)
            let q = FakeQueue([c1, c2])

            // First attempt for s1 never replies -> timeout -> backoff fires -> second attempt succeeds -> s2 succeeds in order
            let sender = WatchOutboxSender(
                timeoutNs: 10_000_000,
                peekFirst: { await q.peek() },
                isReachable: { true },
                transport: { cmd, onResult in
                    Task {
                        let count = await q.recordSend(cmd.id, hold: cmd.id == "s1" ? onResult : nil)
                        if cmd.id == "s1" && count == 1 {
                            // Never reply on first attempt (triggers timeout).
                            return
                        }
                        onResult(true)
                    }
                },
                markDelivered: { cmd in await q.mark(cmd.id) },
                sleep: { ns in
                    // Short sleeps for fast deterministic testing
                    try? await Task.sleep(nanoseconds: min(ns, 25_000_000))
                },
                onBackoffScheduled: { d in await q.recordBackoff(d) }
            )
            let ran = await sender.flushNow()
            expect(ran, "first flushNow ran")
            expect(await sender.currentlySending() == false, "isSending must not stay true after timeout")
            expect(await q.backoffDelays == [2], "timeout must schedule backoff")

            // Wait for retry pass to run and drain s1 then s2
            try? await Task.sleep(nanoseconds: 120_000_000)
            let sentOrder = await q.sent
            let deliveredOrder = await q.delivered
            expect(sentOrder == ["s1", "s1", "s2"], "order must retry s1 then send s2: \(sentOrder)")
            expect(deliveredOrder == ["s1", "s2"], "both delivered in order: \(deliveredOrder)")

            // Late reply after timeout still marks command delivered
            let cLate = WatchCommand.log(id: "late1", src: "A", n: 3, wid: "w", at: nowMs, unit: "kg", item: "i", set: "3", w: 60, r: 8)
            let qLate = FakeQueue([cLate])
            let lateSender = WatchOutboxSender(
                timeoutNs: 10_000_000,
                peekFirst: { await qLate.peek() },
                isReachable: { true },
                isRetryAllowed: { false }, // disable auto-retry so only the late reply can deliver it
                transport: { cmd, onResult in
                    Task { _ = await qLate.recordSend(cmd.id, hold: onResult) }
                },
                markDelivered: { cmd in await qLate.mark(cmd.id) },
                sleep: { ns in try? await Task.sleep(nanoseconds: min(ns, 15_000_000)) }
            )
            _ = await lateSender.flushNow()
            expect(await lateSender.currentlySending() == false, "isSending reset after timeout")
            expect(await qLate.delivered.isEmpty, "not yet delivered before late reply")
            if let delayed = await qLate.popHeldReply() {
                delayed(true)
            } else {
                fail("expected held reply closure")
            }
            try? await Task.sleep(nanoseconds: 50_000_000)
            expect(await qLate.delivered == ["late1"], "late reply after timeout must still mark command delivered")
            print("PASS: WatchOutboxSender timeout, retry, late reply, order")
        }

        // MARK: - WatchLinkLog ring cap and erase
        do {
            let logDir = root.appendingPathComponent("link-log", isDirectory: true)
            let log = WatchLinkLog(baseDirectory: logDir, now: { nowDate })
            for i in 1...310 {
                await log.record("ev", details: "n=\(i)")
            }
            let lines = await log.readLines()
            expect(lines.count == 300, "ring log capped at 300 lines: \(lines.count)")
            expect(lines.first?.hasSuffix("n=11") == true && lines.last?.hasSuffix("n=310") == true, "ring log keeps newest 300 lines")
            await log.erase()
            expect(await log.readLines().isEmpty, "erase clears in-memory lines")
            expect(!fm.fileExists(atPath: logDir.appendingPathComponent(WatchLinkLog.fileName).path), "erase removes link-log.txt")
            print("PASS: WatchLinkLog ring cap and erase")
        }

        // MARK: - WatchStartMachine state machine
        do {
            actor StartRecorder {
                var requests: [WatchStartMachine.Request] = []
                var responses: [WatchStartResponse] = []
                var heldReply: (@Sendable (WatchStartResponse) -> Void)?
                var holdNext = false
                var phases: [WatchStartMachine.Phase] = []

                func enqueue(_ resp: WatchStartResponse) { responses.append(resp) }
                func setHoldNext(_ v: Bool) { holdNext = v }
                func recordPhase(_ p: WatchStartMachine.Phase) { phases.append(p) }
                func nextReply(req: WatchStartMachine.Request, cb: @escaping @Sendable (WatchStartResponse) -> Void) {
                    requests.append(req)
                    if holdNext {
                        holdNext = false
                        heldReply = cb
                        return
                    }
                    let resp = responses.isEmpty ? .closed : responses.removeFirst()
                    cb(resp)
                }
                func popHeld() -> (@Sendable (WatchStartResponse) -> Void)? {
                    let h = heldReply
                    heldReply = nil
                    return h
                }
                func requestCount() -> Int { requests.count }
            }

            let sampleDays = [
                WatchDay(id: "push", name: "Push", n: 4, sug: true),
                WatchDay(id: "pull", name: "Pull", n: 5, sug: false)
            ]
            let sampleStr = ["suggested": "Suggested", "refused": "Finish what is open on your iPhone first"]

            // 1. closed -> open via polling
            let rec1 = StartRecorder()
            await rec1.enqueue(.closed)
            await rec1.enqueue(.days(items: sampleDays, str: sampleStr))
            let m1 = WatchStartMachine(
                timeoutNs: 20_000_000,
                pollIntervalNs: 15_000_000,
                minAutoDaysIntervalMs: 0,
                send: { req, cb in Task { await rec1.nextReply(req: req, cb: cb) } },
                clock: { nowMs },
                sleep: { ns in try? await Task.sleep(nanoseconds: ns) },
                onPhaseChange: { p in await rec1.recordPhase(p) }
            )
            await m1.loadDays()
            expect(await m1.currentPhase() == .closed, "starts closed when iPhone closed")
            expect(await m1.isPolling(), "polls when closed and visible")
            try? await Task.sleep(nanoseconds: 80_000_000)
            expect(await m1.currentPhase() == .list(days: sampleDays, str: sampleStr), "polling transitions closed -> list when iPhone opens")
            expect(!(await m1.isPolling()), "polling stops once list arrives")

            // 2. timeout + late reply after timeout ignored
            let rec2 = StartRecorder()
            await rec2.setHoldNext(true)
            let m2 = WatchStartMachine(
                timeoutNs: 15_000_000,
                pollIntervalNs: 100_000_000,
                send: { req, cb in Task { await rec2.nextReply(req: req, cb: cb) } },
                clock: { nowMs },
                sleep: { ns in try? await Task.sleep(nanoseconds: ns) }
            )
            await m2.loadDays()
            expect(await m2.currentPhase() == .closed, "timeout transitions to closed")
            if let late = await rec2.popHeld() {
                late(.days(items: sampleDays, str: sampleStr))
            } else {
                fail("expected held days reply")
            }
            try? await Task.sleep(nanoseconds: 30_000_000)
            expect(await m2.currentPhase() == .closed, "late reply after timeout must not overwrite closed state")

            // 3. double tap sends only one startDay
            let rec3 = StartRecorder()
            await rec3.enqueue(.days(items: sampleDays, str: sampleStr))
            await rec3.setHoldNext(false)
            let m3 = WatchStartMachine(
                timeoutNs: 50_000_000,
                pollIntervalNs: 100_000_000,
                send: { req, cb in Task { await rec3.nextReply(req: req, cb: cb) } },
                clock: { nowMs },
                sleep: { ns in try? await Task.sleep(nanoseconds: ns) }
            )
            await m3.loadDays()
            await rec3.setHoldNext(true)
            let firstStart = Task { await m3.startDay(sampleDays[0], reqId: "r1") }
            try? await Task.sleep(nanoseconds: 10_000_000)
            let secondAllowed = await m3.startDay(sampleDays[1], reqId: "r2")
            expect(!secondAllowed, "second tap while starting must be ignored")
            let sentCount = await rec3.requestCount()
            expect(sentCount == 2, "only 1 days + 1 startDay sent, got \(sentCount)")
            if let heldStart = await rec3.popHeld() {
                heldStart(.started)
            }
            expect(await firstStart.value == true, "first startDay resolves true")
            expect(await m3.currentPhase() == .starting(day: sampleDays[0]), "stays on starting until workout state arrives")

            // 4. workout state arriving while starting wins and cancels late reply
            await m3.workoutStateArrived()
            let m3Phase = await m3.currentPhase(), m3Polls = await m3.isPolling()
            expect(m3Phase == .loading && !m3Polls, "workoutStateArrived wins over starting")

            // 5. refusal -> refused phase with busy reason
            let rec4 = StartRecorder()
            await rec4.enqueue(.days(items: sampleDays, str: sampleStr))
            await rec4.enqueue(.refused(why: "busy"))
            let m4 = WatchStartMachine(
                timeoutNs: 50_000_000,
                pollIntervalNs: 100_000_000,
                send: { req, cb in Task { await rec4.nextReply(req: req, cb: cb) } },
                clock: { nowMs },
                sleep: { ns in try? await Task.sleep(nanoseconds: ns) }
            )
            await m4.loadDays()
            let startedRefused = await m4.startDay(sampleDays[0], reqId: "r3")
            expect(!startedRefused, "refused startDay returns false")
            expect(await m4.currentPhase() == .refused(why: "busy", str: sampleStr), "refusal enters .refused phase")

            // 5b. started, but the workout state gets lost: the watch asks again instead of staying on Starting
            let rec5 = StartRecorder()
            await rec5.enqueue(.days(items: sampleDays, str: sampleStr))
            await rec5.enqueue(.started)
            await rec5.enqueue(.refused(why: "running"))
            let m5 = WatchStartMachine(
                timeoutNs: 50_000_000,
                pollIntervalNs: 15_000_000,
                minAutoDaysIntervalMs: 0, // the clock stands still here; the 2 s rule has its own test
                send: { req, cb in Task { await rec5.nextReply(req: req, cb: cb) } },
                clock: { nowMs },
                sleep: { ns in try? await Task.sleep(nanoseconds: ns) }
            )
            await m5.loadDays()
            _ = await m5.startDay(sampleDays[0], reqId: "r5")
            try? await Task.sleep(nanoseconds: 60_000_000)
            let asked = await rec5.requestCount()
            expect(asked >= 3, "a lost workout state is asked for again, got \(asked) requests")
            await m5.workoutStateArrived()

            // 6. inactive stops polling; setActive(true) restarts polling from .starting and .loading
            await m2.setActive(false)
            expect(!(await m2.isPolling()), "inactive watch app stops polling")
            let rec6 = StartRecorder()
            await rec6.enqueue(.days(items: sampleDays, str: sampleStr))
            await rec6.enqueue(.started)
            let m6 = WatchStartMachine(
                timeoutNs: 50_000_000,
                pollIntervalNs: 100_000_000,
                send: { req, cb in Task { await rec6.nextReply(req: req, cb: cb) } },
                clock: { nowMs },
                sleep: { ns in try? await Task.sleep(nanoseconds: ns) }
            )
            await m6.loadDays()
            _ = await m6.startDay(sampleDays[0], reqId: "r6")
            await m6.setActive(false)
            expect(!(await m6.isPolling()), "inactive from .starting stops polling")
            await m6.setActive(true)
            expect(await m6.isPolling(), "setActive(true) must restart polling from .starting")
            await m6.workoutStateArrived()
            await m5.setActive(false)
            await m5.setActive(true)
            print("PASS: WatchStartMachine (closed->open, timeout, late reply, double tap, state wins, refusal, inactive, restart from starting)")
        }

        // MARK: - Watch controls: pause/resume elapsed, cancel overlay, ended:cancelled outbox trim
        do {
            let s0 = WatchState(
                wid: "wc",
                rev: 1,
                startedAt: nowMs - 600_000,
                unit: "kg",
                exi: 0,
                items: [
                    WatchItem(u: "i1", name: "Bench", sets: [
                        WatchSet(u: "s1", t: "x", w: 60, r: 8, done: true),
                        WatchSet(u: "s2", t: "x", w: 60, r: 8, done: false)
                    ])
                ]
            )
            expect(WatchFlow.setCounts(in: s0) == (1, 2), "setCounts counts done and total sets")
            expect(WatchFlow.elapsedSeconds(for: s0, now: nowMs) == 600, "initial elapsed is 600s")

            // Pause 3 min ago, pause again (no-op), elapsed stays frozen even at nowMs
            let pauseAt = nowMs - 180_000
            let sPaused = WatchFlow.apply(s0, command: .pause(src: "A", n: 1, wid: "wc", at: pauseAt, unit: "kg"))
            expect(sPaused.paused && sPaused.pausedAt == pauseAt, "pause sets paused and pausedAt")
            expect(WatchFlow.elapsedSeconds(for: sPaused, now: nowMs) == 420, "elapsed frozen while paused")
            let sPaused2 = WatchFlow.apply(sPaused, command: .pause(src: "A", n: 2, wid: "wc", at: pauseAt + 15_000, unit: "kg"))
            expect(sPaused2.pausedAt == pauseAt, "second pause is a no-op")

            // Late resume before running pause began is a no-op
            let sLateResume = WatchFlow.apply(sPaused, command: .resume(src: "A", n: 9, wid: "wc", at: pauseAt - 5_000, unit: "kg"))
            expect(sLateResume.paused && sLateResume.pausedAt == pauseAt, "late resume before pausedAt must be a no-op")

            // Resume 1 min ago (2 min pause), resume again (no-op) -> ~480s elapsed at nowMs
            let resumeAt = nowMs - 60_000
            let sResumed = WatchFlow.apply(sPaused2, command: .resume(src: "A", n: 3, wid: "wc", at: resumeAt, unit: "kg"))
            expect(!sResumed.paused && sResumed.pausedAt == nil && sResumed.pausedMs == 120_000, "resume shifts startedAt and tracks pausedMs")
            expect(WatchFlow.elapsedSeconds(for: sResumed, now: nowMs) == 480, "elapsed skips 2 min pause")
            let sResumed2 = WatchFlow.apply(sResumed, command: .resume(src: "A", n: 4, wid: "wc", at: resumeAt + 10_000, unit: "kg"))
            expect(sResumed2.startedAt == sResumed.startedAt && sResumed2.pausedMs == sResumed.pausedMs, "second resume is a no-op")

            // Missing pause fields in older v2 JSON decode cleanly
            let oldV2JSON = #"{"v":2,"wid":"wc","unit":"kg","exi":0,"items":[]}"#.data(using: .utf8)!
            guard case .ok(let oldDecoded) = WatchState.decode(from: oldV2JSON) else {
                fail("expected .ok for v2 JSON without pause fields")
            }
            expect(!oldDecoded.paused && oldDecoded.pausedAt == nil && oldDecoded.pausedMs == 0, "missing pause fields default to false/nil/0")

            // Predicted cancel leaves workout immediately; older state for same wid does not bring it back
            let logCmd = WatchCommand.log(id: "cl1", src: "A", n: 5, wid: "wc", at: nowMs, unit: "kg", item: "i1", set: "s2", w: 60, r: 8)
            let cancelCmd = WatchCommand.cancel(id: "cc1", src: "A", n: 6, wid: "wc", at: nowMs + 1000, unit: "kg")
            let otherCmd = WatchCommand.log(id: "co1", src: "A", n: 7, wid: "other", at: nowMs + 2000, unit: "kg", item: "ix", set: "sx", w: 40, r: 10)
            var disk = WatchDiskStore(
                meta: WatchMeta(src: "A", lastN: 7, lastSeq: 10, gen: 1),
                state: s0,
                outbox: [logCmd, cancelCmd, otherCmd],
                overlay: [logCmd, cancelCmd, otherCmd]
            )
            let viewCancelled = WatchFlow.view(state: s0, overlay: disk.overlay, src: "A")
            expect(viewCancelled.cancelled && WatchFlow.screen(for: viewCancelled, now: nowMs) == .waiting, "predicted cancel goes to day list")

            let oldStateEnv = WatchEnvelope(seq: 20, gen: 1, stateData: try! JSONEncoder().encode(s0), ended: nil)
            let afterOldState = WatchFlow.applyEnvelope(oldStateEnv, to: disk)
            expect(afterOldState.accepted, "envelope accepted")
            let viewAfterOld = WatchFlow.view(state: afterOldState.store.state!, overlay: afterOldState.store.overlay, src: "A")
            expect(viewAfterOld.cancelled && WatchFlow.screen(for: viewAfterOld, now: nowMs) == .waiting, "older state after cancel must not bring workout back")
            disk = afterOldState.store

            // Older iPhone build answering unknown kind as stale (advancing done.n >= cancel.n) lets watch follow iPhone state
            var ackedState = s0
            ackedState.done = WatchDone(src: "A", n: 6)
            let ackedEnv = WatchEnvelope(seq: 25, gen: 1, stateData: try! JSONEncoder().encode(ackedState), ended: nil)
            let afterAcked = WatchFlow.applyEnvelope(ackedEnv, to: disk)
            let viewAfterAcked = WatchFlow.view(state: afterAcked.store.state!, overlay: afterAcked.store.overlay, src: "A")
            expect(!viewAfterAcked.cancelled, "older iPhone advancing done.n clears cancel overlay")

            // T7 #12: Cancel while iPhone is blocked (editor open) shows .waitingPhone until done.src matches and done.n >= cancel.n
            var blockedState = s0
            blockedState.block = "phone"
            let blockedViewWaiting = WatchFlow.view(state: blockedState, overlay: disk.overlay, src: "A")
            expect(blockedViewWaiting.cancelled && WatchFlow.screen(for: blockedViewWaiting, now: nowMs) == .waitingPhone, "cancel while blocked shows waitingPhone")
            var blockedStateDone = blockedState
            blockedStateDone.done = WatchDone(src: "A", n: 6)
            let blockedViewDone = WatchFlow.view(state: blockedStateDone, overlay: WatchFlow.trimOverlay(disk.overlay, state: blockedStateDone, src: "A"), src: "A")
            expect(!blockedViewDone.cancelled, "cancel cleared once iPhone done.n >= cancel.n")

            // T7 #13: SetDraft allows reps above 100 without clamping to 100
            var highRepsDraft = WatchFlow.SetDraft(shownWeight: 20, opts: [20], reps: 120, unit: "kg")
            highRepsDraft.touchReps(125)
            expect(highRepsDraft.reps == 125, "SetDraft.touchReps must not clamp values above 100")

            // ended:cancelled removes cancel and all other commands for that wid from outbox and overlay, keeps other wid
            let endedCancelEnv = WatchEnvelope(seq: 30, gen: 1, stateData: nil, ended: WatchEnded(wid: "wc", how: "cancelled"))
            let afterEndedCancel = WatchFlow.applyEnvelope(endedCancelEnv, to: disk)
            expect(afterEndedCancel.didEndCurrent && afterEndedCancel.store.state == nil, "ended:cancelled clears current state")
            expect(afterEndedCancel.store.outbox.map(\.id) == ["co1"], "ended:cancelled removes cancel and all wc commands from outbox")
            expect(afterEndedCancel.store.overlay.map(\.id) == ["co1"], "ended:cancelled removes all wc commands from overlay")

            print("PASS: watch controls (pause/resume elapsed, cancel overlay, older iPhone stale, ended:cancelled outbox trim)")
        }

        // MARK: - T11: shared hold sync, pause freezes hold+rest, storm prevention
        do {
            let hSet = WatchSet(u: "h1", t: "x", w: 0, r: 30, done: false)
            let hSet2 = WatchSet(u: "h2", t: "x", w: 0, r: 30, done: false)
            let hItem = WatchItem(u: "ih", name: "Plank", hold: true, target: 30, sets: [hSet, hSet2])
            let stHeld = WatchState(wid: "wh", rev: 1, unit: "kg", exi: 0, holdSet: "h1", holdStart: nowMs + 5_000, holdTarget: 40, items: [hItem])
            let stNoHold = WatchState(wid: "wh", rev: 2, unit: "kg", exi: 0, holdSet: nil, items: [hItem])
            let localRunning = WatchHoldTimer(wid: "wh", set: "h1", startedAt: nowMs, secs: nil, target: 30)
            let synced = WatchFlow.reconcileHold(localRunning, state: stHeld, endedWid: nil)
            expect(synced?.set == "h1" && synced?.startedAt == nowMs + 5_000 && synced?.target == 40, "reconcileHold keeps same hold and syncs start/target from iPhone")
            let fromPhone = WatchFlow.reconcileHold(nil, state: stHeld, endedWid: nil)
            expect(fromPhone?.set == "h1" && fromPhone?.startedAt == nowMs + 5_000 && fromPhone?.target == 40, "reconcileHold creates hold timer when iPhone starts hold")
            let pendingStart = [WatchCommand.holdStart(src: "A", n: 1, wid: "wh", at: nowMs, unit: "kg", item: "ih", set: "h1", target: 30)]
            let keptPending = WatchFlow.reconcileHold(localRunning, state: stNoHold, endedWid: nil, overlay: pendingStart)
            expect(keptPending == localRunning, "stale state without hold must not cancel pending holdStart")
            let pendingStop = [WatchCommand.holdStop(src: "A", n: 2, wid: "wh", at: nowMs + 10_000, unit: "kg", set: "h1", secs: 10)]
            let localStopped = WatchHoldTimer(wid: "wh", set: "h1", startedAt: nil, secs: 10, target: 30)
            let keptStopped = WatchFlow.reconcileHold(localStopped, state: stHeld, endedWid: nil, overlay: pendingStop)
            expect(keptStopped?.startedAt == nil && keptStopped?.secs == 10, "pending holdStop keeps local stopped timer until iPhone applies it")

            let encoded = try! JSONEncoder().encode(stHeld)
            guard case .ok(let decoded) = WatchState.decode(from: encoded) else { fail("decode holdSet") }
            expect(decoded.holdSet == "h1" && decoded.holdStart == nowMs + 5_000 && decoded.holdTarget == 40, "holdSet/holdStart/holdTarget round-trip through Codable")

            // Pause freezes hold and rest; resume shifts all three; log/skip/add while paused resume first
            var ps = WatchState(wid: "wp", rev: 1, startedAt: nowMs, unit: "kg", exi: 0, holdSet: "h1", holdStart: nowMs + 1_000, holdTarget: 30, restRef: "h0", restStart: nowMs + 2_000, restEnd: nowMs + 92_000, restTotal: 90, items: [hItem])
            ps = WatchFlow.apply(ps, command: .pause(src: "A", n: 1, wid: "wp", at: nowMs + 10_000, unit: "kg"))
            expect(ps.paused && ps.pausedAt == nowMs + 10_000, "pause sets pausedAt")
            // Screen must keep paused rest even well past restEnd
            if case .rest = WatchFlow.screen(for: ps, now: nowMs + 300_000) {
                // expected
            } else { fail("paused rest must stay on .rest screen even past restEnd") }
            // Resume after 20 s shifts startedAt, holdStart, restStart, restEnd
            let resumed = WatchFlow.apply(ps, command: .resume(src: "A", n: 2, wid: "wp", at: nowMs + 30_000, unit: "kg"))
            expect(!resumed.paused && resumed.startedAt == nowMs + 20_000 && resumed.holdStart == nowMs + 21_000 && resumed.restStart == nowMs + 22_000 && resumed.restEnd == nowMs + 112_000, "resume shifts workout, hold, and rest by paused duration")
            // Skip while paused resumes first at tap time
            let skippedWhilePaused = WatchFlow.apply(ps, command: .skip(src: "A", n: 2, wid: "wp", at: nowMs + 25_000, unit: "kg", ref: "h0"))
            expect(!skippedWhilePaused.paused && skippedWhilePaused.restEnd == nil && skippedWhilePaused.startedAt == nowMs + 15_000, "skip while paused resumes first at tap time")
            // Add +15 while paused resumes first and shifts restEnd
            let addedWhilePaused = WatchFlow.apply(ps, command: .add(src: "A", n: 2, wid: "wp", at: nowMs + 25_000, unit: "kg", ref: "h0", secs: 15))
            expect(!addedWhilePaused.paused && addedWhilePaused.restEnd == nowMs + 122_000, "add +15 while paused resumes first and shifts restEnd")
            // Log while paused resumes first and clears holdSet
            let loggedWhilePaused = WatchFlow.apply(ps, command: .log(src: "A", n: 2, wid: "wp", at: nowMs + 25_000, unit: "kg", item: "ih", set: "h1", w: 0, r: 30, tgt: 30))
            expect(!loggedWhilePaused.paused && loggedWhilePaused.holdSet == nil && loggedWhilePaused.items[0].sets[0].done, "log while paused resumes first and clears holdSet")

            // WatchStartMachine storm prevention: none while workout shown, max 1 in flight, >= 2s cooldown, Retry bypasses cooldown
            final class StormProbe: @unchecked Sendable {
                private let lock = NSLock()
                var count = 0
                var now: Double = 100_000
                func inc() -> Int { lock.lock(); defer { lock.unlock() }; count += 1; return count }
                func getCount() -> Int { lock.lock(); defer { lock.unlock() }; return count }
                func getNow() -> Double { lock.lock(); defer { lock.unlock() }; return now }
                func advance(_ ms: Double) { lock.lock(); defer { lock.unlock() }; now += ms }
            }
            let storm = StormProbe()
            let stormMachine = WatchStartMachine(
                timeoutNs: 1_000_000_000,
                pollIntervalNs: 5_000_000_000,
                minAutoDaysIntervalMs: 2_000,
                send: { _, reply in
                    _ = storm.inc()
                    reply(.refused(why: "closed"))
                },
                clock: { storm.getNow() },
                sleep: { _ in try? await Task.sleep(nanoseconds: 20_000_000) }
            )
            await stormMachine.loadDays()
            expect(storm.getCount() == 1, "first loadDays sends 1 request")
            // Within 2s, automatic loadDays must be suppressed
            storm.advance(500)
            await stormMachine.loadDays()
            await stormMachine.setActive(true)
            expect(storm.getCount() == 1, "automatic days requests within 2s must be suppressed")
            // Retry tap bypasses 2s cooldown
            await stormMachine.retry()
            expect(storm.getCount() == 2, "Retry tap may ask at once")
            // Workout state arrived suppresses further requests
            await stormMachine.workoutStateArrived()
            storm.advance(10_000)
            await stormMachine.loadDays()
            await stormMachine.setActive(true)
            await stormMachine.retry()
            expect(storm.getCount() == 2, "no days requests while workout state is shown")

            // Review finding #1: confirmed running hold cleared on iPhone -> watch drops it and sends no log
            let confirmedDropped = WatchFlow.reconcileHold(localRunning, state: stNoHold, endedWid: nil, overlay: [])
            expect(confirmedDropped == nil, "confirmed running hold must clear when iPhone state has no holdSet")
            // Idle target choice stays when state.holdSet is nil
            let idleChoice = WatchHoldTimer(wid: "wh", set: "h1", startedAt: nil, heldMs: nil, paused: false, secs: nil, target: 40)
            expect(WatchFlow.reconcileHold(idleChoice, state: stNoHold, endedWid: nil, overlay: []) == idleChoice, "idle target choice stays when state.holdSet is nil")

            // T12: holdPause, holdResume, holdReset, offline order, workout pause combined
            let hStart = WatchCommand.holdStart(src: "W", n: 10, wid: "w12", at: nowMs, unit: "kg", item: "ih", set: "h1", target: 30)
            let hPause1 = WatchCommand.holdPause(src: "W", n: 11, wid: "w12", at: nowMs + 10_000, unit: "kg", set: "h1")
            let hResume1 = WatchCommand.holdResume(src: "W", n: 12, wid: "w12", at: nowMs + 25_000, unit: "kg", set: "h1")
            let hPause2 = WatchCommand.holdPause(src: "W", n: 13, wid: "w12", at: nowMs + 30_000, unit: "kg", set: "h1")
            let hPauseStale = WatchCommand.holdPause(src: "W", n: 14, wid: "w12", at: nowMs + 5_000, unit: "kg", set: "h1")
            let hReset = WatchCommand.holdReset(src: "W", n: 15, wid: "w12", at: nowMs + 35_000, unit: "kg", set: "h1")
            var s12 = WatchState(wid: "w12", rev: 1, startedAt: nowMs, unit: "kg", exi: 0, items: [hItem])
            s12 = WatchFlow.apply(s12, command: hStart)
            s12 = WatchFlow.apply(s12, command: hPause1)
            expect(s12.holdSet == "h1" && s12.holdPaused && s12.holdStart == nil && s12.holdHeldMs == 10_000, "holdPause freezes hold and stores heldMs")
            // Workout pause + resume leaves a self-paused hold paused
            s12 = WatchFlow.apply(s12, command: .pause(src: "W", n: 16, wid: "w12", at: nowMs + 12_000, unit: "kg"))
            s12 = WatchFlow.apply(s12, command: .resume(src: "W", n: 17, wid: "w12", at: nowMs + 20_000, unit: "kg"))
            expect(s12.holdPaused && s12.holdStart == nil && s12.holdHeldMs == 10_000, "workout resume leaves self-paused hold paused")
            // Resume hold at +25s, pause again at +30s -> 15s total held (pause never added)
            s12 = WatchFlow.apply(s12, command: hResume1)
            expect(!s12.holdPaused && s12.holdStart == nowMs + 25_000 && s12.holdHeldMs == 10_000, "holdResume continues with heldMs")
            s12 = WatchFlow.apply(s12, command: hPause2)
            expect(s12.holdPaused && s12.holdStart == nil && s12.holdHeldMs == 15_000, "second holdPause accumulates only held time (15s)")
            // Out-of-date holdPause ignored
            s12 = WatchFlow.apply(s12, command: hPauseStale)
            expect(s12.holdHeldMs == 15_000, "out-of-date holdPause is ignored")
            // Remaining and held seconds helpers
            expect(WatchFlow.holdHeldSecs(startedAt: nil, heldMs: 15_000, paused: true, target: 30, nowMs: nowMs + 99_000) == 15, "holdHeldSecs freezes while paused")
            expect(WatchFlow.holdRemainingSecs(startedAt: nil, heldMs: 15_000, paused: true, target: 30, nowMs: nowMs + 99_000) == 15, "holdRemainingSecs freezes while paused")
            expect(WatchFlow.holdHeldSecs(startedAt: nil, heldMs: 400, paused: true, target: 30, nowMs: nowMs) == 0, "sub-second hold gives 0 held secs")
            // Reconcile paused hold with pending holdPause vs confirmed nil
            let localPaused = WatchHoldTimer(wid: "wh", set: "h1", startedAt: nil, heldMs: 10_000, paused: true, target: 30)
            let pendingPause = [WatchCommand.holdPause(src: "A", n: 2, wid: "wh", at: nowMs + 10_000, unit: "kg", set: "h1")]
            expect(WatchFlow.reconcileHold(localPaused, state: stHeld, endedWid: nil, overlay: pendingPause)?.paused == true, "pending holdPause keeps paused local timer")
            expect(WatchFlow.reconcileHold(localPaused, state: stNoHold, endedWid: nil, overlay: []) == nil, "confirmed paused hold clears when iPhone state has no holdSet")
            // holdReset clears hold and zeroes set reps
            s12 = WatchFlow.apply(s12, command: hReset)
            expect(s12.holdSet == nil && !s12.holdPaused && s12.holdHeldMs == nil && s12.items[0].sets[0].r == 0 && !s12.items[0].sets[0].done, "holdReset clears hold and leaves set undone")
            // holdPaused/holdHeldMs round-trip through Codable
            let stPaused = WatchState(wid: "wh", rev: 3, unit: "kg", exi: 0, holdSet: "h1", holdStart: nil, holdTarget: 30, holdPaused: true, holdHeldMs: 12_500, items: [hItem])
            let encP = try! JSONEncoder().encode(stPaused)
            guard case .ok(let decP) = WatchState.decode(from: encP) else { fail("decode holdPaused") }
            expect(decP.holdPaused && decP.holdHeldMs == 12_500 && decP.holdStart == nil, "holdPaused and holdHeldMs round-trip through Codable")

            print("PASS: T11 + T12 shared hold sync, pause/resume/reset, offline order, storm prevention")
        }

        // T13: holdId, effectiveHold, screen holdSet priority, StartMachine polling after .started
        do {
            let nowMs: Double = 1_735_700_000_000
            let hItem = WatchItem(u: "hi1", name: "Plank", hold: true, target: 30, bw: true, sets: [
                WatchSet(u: "hi1-x1", t: "x", w: 0, r: 0),
                WatchSet(u: "hi1-x2", t: "x", w: 0, r: 0)
            ])
            let otherItem = WatchItem(u: "oi1", name: "Bench", sets: [
                WatchSet(u: "oi1-x1", t: "x", w: 60, r: 10)
            ])

            // #2: holdId mismatch ignored; matching works; missing holdId still works
            var s13 = WatchState(wid: "w13", rev: 1, startedAt: nowMs, unit: "kg", exi: 0, items: [hItem])
            s13 = WatchFlow.apply(s13, command: .holdStart(src: "W", n: 1, wid: "w13", at: nowMs, unit: "kg", item: "hi1", set: "hi1-x1", holdId: "hid-1", target: 30))
            expect(s13.holdId == "hid-1", "T13 holdStart records holdId")
            s13 = WatchFlow.apply(s13, command: .holdPause(src: "W", n: 2, wid: "w13", at: nowMs + 5_000, unit: "kg", set: "hi1-x1", holdId: "hid-wrong"))
            expect(!s13.holdPaused && s13.holdId == "hid-1", "T13 holdPause with wrong holdId ignored")
            s13 = WatchFlow.apply(s13, command: .log(src: "W", n: 3, wid: "w13", at: nowMs + 6_000, unit: "kg", item: "hi1", set: "hi1-x1", holdId: "hid-wrong", w: 0, r: 10))
            expect(!s13.items[0].sets[0].done, "T13 hold-log with wrong holdId ignored")
            s13 = WatchFlow.apply(s13, command: .holdPause(src: "W", n: 4, wid: "w13", at: nowMs + 10_000, unit: "kg", set: "hi1-x1", holdId: "hid-1"))
            expect(s13.holdPaused && s13.holdHeldMs == 10_000, "T13 matching holdId pauses hold")
            s13 = WatchFlow.apply(s13, command: .holdReset(src: "W", n: 5, wid: "w13", at: nowMs + 12_000, unit: "kg", set: "hi1-x1"))
            expect(s13.holdSet == nil && s13.holdId == nil, "T13 legacy command without holdId still resets")

            // #3: effectiveHold overlays shifted start/heldMs from predicted viewState
            let localTimer = WatchHoldTimer(wid: "w13", set: "hi1-x1", holdId: "hid-2", startedAt: nowMs, heldMs: 0, paused: false, target: 30, weight: 10, unit: "kg")
            let rawSt = WatchState(wid: "w13", rev: 2, startedAt: nowMs, paused: false, unit: "kg", exi: 0, holdSet: "hi1-x1", holdId: "hid-2", holdStart: nowMs, holdTarget: 30, holdPaused: false, holdHeldMs: 0, items: [hItem])
            let ov = [
                WatchCommand.pause(src: "W", n: 1, wid: "w13", at: nowMs + 5_000, unit: "kg"),
                WatchCommand.resume(src: "W", n: 2, wid: "w13", at: nowMs + 25_000, unit: "kg")
            ]
            let viewSt = WatchFlow.view(state: rawSt, overlay: ov, src: "W")
            let eff = WatchFlow.effectiveHold(local: localTimer, viewState: viewSt)
            expect(eff?.startedAt == nowMs + 20_000 && eff?.weight == 10, "T13 effectiveHold shifts start forward by paused duration and keeps local weight")

            // #6: WatchFlow.screen shows holdSet item/set before nextUndoneSet
            let scrSt = WatchState(wid: "w13s", rev: 1, startedAt: nowMs, unit: "kg", exi: 0, holdSet: "hi1-x2", holdId: "hid-3", holdStart: nowMs, holdTarget: 30, items: [otherItem, hItem])
            if case .hold(let it, let st) = WatchFlow.screen(for: scrSt, now: nowMs) {
                expect(it.u == "hi1" && st.u == "hi1-x2", "T13 screen shows active holdSet before current item nextUndoneSet")
            } else {
                fail("T13 expected .hold screen for active holdSet")
            }

            // #9: WatchStartMachine polls days after .started (at most every 2s), nothing while startDay is in flight
            final class ClockBox: @unchecked Sendable { var now: Double = 10_000 }
            final class DaysCount: @unchecked Sendable { var n: Int = 0 }
            let clk = ClockBox()
            let dc = DaysCount()
            let sampleDay = WatchDay(id: "push", name: "Push", n: 5, sug: true)
            let machine = WatchStartMachine(
                timeoutNs: 1_000_000_000,
                pollIntervalNs: 10_000_000,
                minAutoDaysIntervalMs: 2_000,
                send: { req, reply in
                    switch req {
                    case .days:
                        dc.n += 1
                        if dc.n == 1 {
                            reply(.days(items: [sampleDay], str: [:]))
                        } else {
                            reply(.refused(why: "running"))
                        }
                    case .startDay:
                        reply(.started)
                    }
                },
                clock: { clk.now },
                sleep: { _ in try? await Task.sleep(nanoseconds: 25_000_000) }
            )
            await machine.loadDays(force: true)
            let started = await machine.startDay(sampleDay, reqId: "r1")
            expect(started, "T13 startDay returns true on .started")
            // Advance clock past minAutoDaysIntervalMs and let poll tick run
            clk.now += 2_500
            try? await Task.sleep(nanoseconds: 80_000_000)
            expect(dc.n >= 2, "T13 WatchStartMachine polls days after .started when state was lost (count=\(dc.n))")
            await machine.workoutStateArrived()

            print("PASS: T13 holdId, effectiveHold, screen holdSet priority, StartMachine polling")
        }

        // T14 #5: reconcileHold matches pending hold commands by holdId when both sides have one
        do {
            let nowMs: Double = 1_735_800_000_000
            let hItem = WatchItem(u: "hi14", name: "Plank", hold: true, target: 30, bw: true, sets: [
                WatchSet(u: "hi14-x1", t: "x", w: 0, r: 0)
            ])
            let stB = WatchState(
                wid: "w14",
                rev: 1,
                startedAt: nowMs,
                unit: "kg",
                exi: 0,
                holdSet: "hi14-x1",
                holdId: "hid-B",
                holdStart: nowMs,
                holdTarget: 30,
                holdPaused: false,
                holdHeldMs: 0,
                items: [hItem]
            )
            let resetA: [WatchCommand] = [
                .holdReset(src: "W", n: 1, wid: "w14", at: nowMs - 1_000, unit: "kg", set: "hi14-x1", holdId: "hid-A")
            ]
            // Pending Reset for attempt A must NOT hide attempt B (both when hold is nil and when hold is attempt B)
            let fromStateB = WatchFlow.reconcileHold(nil, state: stB, endedWid: nil, overlay: resetA)
            expect(fromStateB?.holdId == "hid-B" && fromStateB?.startedAt == nowMs, "T14 #5 pending reset for A must not hide state attempt B")

            let localB = WatchHoldTimer(wid: "w14", set: "hi14-x1", holdId: "hid-B", startedAt: nowMs, heldMs: 0, paused: false, target: 30)
            let keptB = WatchFlow.reconcileHold(localB, state: stB, endedWid: nil, overlay: resetA)
            expect(keptB?.holdId == "hid-B" && keptB?.startedAt == nowMs, "T14 #5 pending reset for A must not clear local attempt B")

            // The watch reset A (its idle timer has no id) while the iPhone already runs B
            let idleAfterReset = WatchHoldTimer(wid: "w14", set: "hi14-x1", startedAt: nil, paused: false, target: 30)
            expect(WatchFlow.reconcileHold(idleAfterReset, state: stB, endedWid: nil, overlay: resetA)?.startedAt == nowMs, "idle timer after resetting A must show the iPhone's attempt B")
            let localA = WatchHoldTimer(wid: "w14", set: "hi14-x1", holdId: "hid-A", startedAt: nowMs - 9_000, heldMs: 0, paused: false, target: 30)
            expect(WatchFlow.reconcileHold(localA, state: stB, endedWid: nil, overlay: [])?.holdId == "hid-B", "the iPhone's newer attempt replaces a confirmed local one")

            // Pending Reset for attempt B MUST hide attempt B
            let resetB: [WatchCommand] = [
                .holdReset(src: "W", n: 2, wid: "w14", at: nowMs + 1_000, unit: "kg", set: "hi14-x1", holdId: "hid-B")
            ]
            expect(WatchFlow.reconcileHold(nil, state: stB, endedWid: nil, overlay: resetB) == nil, "T14 #5 pending reset for B hides state attempt B")
            expect(WatchFlow.reconcileHold(localB, state: stB, endedWid: nil, overlay: resetB) == nil, "T14 #5 pending reset for B clears local attempt B")

            // Legacy command without holdId still matches by set
            let resetLegacy: [WatchCommand] = [
                .holdReset(src: "W", n: 3, wid: "w14", at: nowMs + 2_000, unit: "kg", set: "hi14-x1")
            ]
            expect(WatchFlow.reconcileHold(nil, state: stB, endedWid: nil, overlay: resetLegacy) == nil, "T14 #5 legacy reset without holdId matches by set")
            expect(WatchFlow.reconcileHold(localB, state: stB, endedWid: nil, overlay: resetLegacy) == nil, "T14 #5 legacy reset without holdId clears local timer")

            print("PASS: T14 #5 reconcileHold matches pending hold commands by holdId")
        }

        print("ALL WATCH TESTS PASSED")
    }
}
EOF

swiftc -swift-version 6 -parse-as-library \
  "$REPO_ROOT/ios/Shared/WatchModel.swift" \
  "$REPO_ROOT/ios/Shared/WatchFlow.swift" \
  "$REPO_ROOT/ios/Watch/WatchOutbox.swift" \
  "$REPO_ROOT/ios/Sources/GainPath/WatchInboxCore.swift" \
  "$REPO_ROOT/ios/Sources/GainPath/WatchLinkLog.swift" \
  "$REPO_ROOT/ios/Sources/GainPath/HealthQueueCore.swift" \
  "$TMP_DIR/main.swift" \
  -o "$TMP_DIR/test-watch"

GP_WATCH_FIXTURE="$REPO_ROOT/scripts/fixtures/watch-flow.json" "$TMP_DIR/test-watch"
