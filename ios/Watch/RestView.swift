import SwiftUI

// MARK: - Rating option definitions

@MainActor func watchRirOptions(store: WatchStore) -> [QuarterRatingOption] {
    [
        QuarterRatingOption(
            id: "easy",
            display: "5+",
            a11yLabel: store.label("r5", fallback: "feel_easy"),
            tint: GPTheme.rateEasy
        ),
        QuarterRatingOption(
            id: "good",
            display: "3–4",
            a11yLabel: store.label("r34", fallback: "feel_good"),
            tint: GPTheme.rateGood
        ),
        QuarterRatingOption(
            id: "hard",
            display: "1–2",
            a11yLabel: store.label("r12", fallback: "feel_hard"),
            tint: GPTheme.rateHard
        ),
        QuarterRatingOption(
            id: "max",
            display: "0",
            a11yLabel: store.label("r0", fallback: "feel_max"),
            tint: GPTheme.rateMax
        )
    ]
}

@MainActor func watchOverallOptions(store: WatchStore) -> [QuarterRatingOption] {
    [
        QuarterRatingOption(
            id: "easy",
            display: store.label("o_easy", fallback: "ov_easy"),
            a11yLabel: store.label("o_easy", fallback: "ov_easy"),
            tint: GPTheme.rateEasy
        ),
        QuarterRatingOption(
            id: "good",
            display: store.label("o_good", fallback: "ov_good"),
            a11yLabel: store.label("o_good", fallback: "ov_good"),
            tint: GPTheme.rateGood
        ),
        QuarterRatingOption(
            id: "hard",
            display: store.label("o_hard", fallback: "ov_hard"),
            a11yLabel: store.label("o_hard", fallback: "ov_hard"),
            tint: GPTheme.rateHard
        ),
        QuarterRatingOption(
            id: "max",
            display: store.label("o_max", fallback: "ov_max"),
            a11yLabel: store.label("o_max", fallback: "ov_max"),
            tint: GPTheme.rateMax
        )
    ]
}

// MARK: - Rest screen (full-bleed draining water level)

struct RestTimerView: View {
    @ObservedObject var store: WatchStore
    let until: Double
    let ref: String
    let rateItem: WatchItem?
    let next: WatchFlow.NextTarget?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isLuminanceReduced) private var isLuminanceReduced
    @Environment(\.stageTop) private var stageTop
    @State private var totalDuration: Double = 90
    @State private var ratingLocked: Bool = false

    private var endDate: Date {
        Date(timeIntervalSince1970: until / 1000.0)
    }

    var body: some View {
        Group {
            if let rateItem {
                // During rest with a pending rating, show ONLY the rating with rest time small on the clock's line.
                LastSetRatingView(
                    store: store,
                    item: rateItem,
                    restUntil: until,
                    isLocked: ratingLocked,
                    onSelect: { feel in
                        guard !ratingLocked else { return }
                        ratingLocked = true
                        store.rateItem(rateItem, feel: feel)
                    },
                    onSkip: {
                        guard !ratingLocked else { return }
                        ratingLocked = true
                        store.rateItem(rateItem, feel: nil)
                    }
                )
            } else {
                drainingRestBody
            }
        }
        .onAppear {
            syncTotalDuration()
        }
        .onChange(of: until) { oldUntil, newUntil in
            if newUntil > oldUntil {
                let deltaSec = (newUntil - oldUntil) / 1000.0
                if let serverTotal = store.viewState.restTotal, serverTotal > 0 {
                    totalDuration = max(totalDuration, serverTotal)
                } else {
                    totalDuration += deltaSec
                }
            }
        }
        .task(id: until) {
            let delay = endDate.timeIntervalSinceNow
            if delay > 0 {
                try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            }
            guard !Task.isCancelled else { return }
            store.reconcileRestNow()
        }
        .task(id: ratingLocked) {
            guard ratingLocked else { return }
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled else { return }
            ratingLocked = false
        }
        .onChange(of: rateItem?.u) { _, _ in
            ratingLocked = false
        }
        .onChange(of: store.saveErrorCount) { _, _ in
            ratingLocked = false
        }
    }

    private var drainingRestBody: some View {
        TimelineView(.periodic(from: .now, by: isLuminanceReduced ? 60.0 : 1.0)) { context in
            let paused = store.viewState.paused
            let refDate = paused ? Date(timeIntervalSince1970: (store.viewState.pausedAt ?? context.date.timeIntervalSince1970 * 1000.0) / 1000.0) : context.date
            let remaining = max(0, endDate.timeIntervalSince(refDate))
            let remainingSecs = Int(ceil(remaining))
            let fraction = totalDuration > 0 ? min(1, max(0, remaining / totalDuration)) : 0
            let isLastFive = remainingSecs <= 5 && remainingSecs > 0

            GeometryReader { geo in
                ZStack {
                    // Full-bleed draining water level (#1E3A28) + 2 pt lime waterline.
                    if !isLuminanceReduced {
                        GeometryReader { fillGeo in
                            let fillHeight = fillGeo.size.height * CGFloat(fraction)
                            VStack(spacing: 0) {
                                Spacer(minLength: 0)
                                Rectangle()
                                    .fill(GPTheme.lime)
                                    .frame(height: 2)
                                    .opacity(fraction > 0.01 ? 1.0 : 0.0)
                                Rectangle()
                                    .fill(GPTheme.restFill)
                                    .frame(height: fillHeight)
                            }
                            .animation(reduceMotion || paused ? nil : .linear(duration: 1.0), value: remainingSecs)
                        }
                        .padding(.top, -stageTop) // the level starts behind the clock
                    }

                    // Centre time + next target
                    VStack(spacing: 4) {
                        Spacer(minLength: 0)

                        Text(restDisplayText(remainingSecs: remainingSecs))
                            .font(.system(size: geo.size.width >= 188 ? 64 : 58, weight: .black).width(.compressed).monospacedDigit())
                            .foregroundStyle(timerColor(isLastFive: isLastFive))
                            .lineLimit(1)
                            .minimumScaleFactor(0.45)
                            .allowsTightening(true)
                            .layoutPriority(1)
                            .accessibilityLabel(store.label("rest_timer_a11y", fallback: "rest_timer_a11y"))
                            .accessibilityValue(watchSpokenDuration(remainingSecs))

                        nextTargetView
                            .padding(.horizontal, 12)

                        Spacer(minLength: 0)

                        // Bottom corner round buttons: +15 left, Skip right
                        HStack {
                            RoundActionButton(
                                title: "+15",
                                filledLime: false,
                                size: 46,
                                accessibilityLabel: store.label("add15_a11y", fallback: "add_15s_a11y")
                            ) {
                                store.addRest(ref: ref, secs: 15)
                            }
                            Spacer(minLength: 0)
                            RoundActionButton(
                                systemName: "forward.end.fill",
                                filledLime: true,
                                size: 46,
                                accessibilityLabel: store.label("skip_rest_a11y", fallback: "skip_rest_a11y")
                            ) {
                                store.skipRest(ref: ref)
                            }
                        }
                        .padding(.horizontal, 12)
                        .padding(.bottom, 10)
                    }
                    .frame(width: geo.size.width, height: geo.size.height)
                }
            }
        }
        .corner {
            HeartRateBadge(store: store)
        }
    }

    private func restDisplayText(remainingSecs: Int) -> String {
        if isLuminanceReduced {
            let mins = remainingSecs / 60
            return "\(mins):--"
        }
        return watchFormatDuration(remainingSecs)
    }

    private func timerColor(isLastFive: Bool) -> Color {
        if isLuminanceReduced { return .white.opacity(0.6) }
        return isLastFive ? GPTheme.lime : .white
    }

    @ViewBuilder
    private var nextTargetView: some View {
        if let info = nextTargetContent() {
            if let name = info.nextName {
                Text(name)
                    .font(.system(size: 14, weight: .bold).width(.condensed))
                    .foregroundStyle(isLuminanceReduced ? .white.opacity(0.6) : .white)
                    .lineLimit(2)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityHidden(true) // the line below says it
            }
            Text(info.text)
                .font(
                    info.isName
                        ? .system(size: 14, weight: .bold).width(.condensed)
                        : .system(size: 15, weight: .medium).monospacedDigit()
                )
                .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.55) : GPTheme.quiet)
                .lineLimit(info.isName ? 2 : 1)
                .minimumScaleFactor(0.45)
                .allowsTightening(true)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityLabel(info.a11y)
        }
    }

    private func nextTargetContent() -> (text: String, a11y: String, isName: Bool, nextName: String?)? {
        guard let next else { return nil }
        switch next {
        case .set(let itemName, let setNumber, let totalSets, _):
            // Show "60 kg × 8" from the state, handling base weight and wl just like SetEntryView.
            let state = store.viewState
            let item = state.items.indices.contains(state.exi) ? state.items[state.exi] : nil
            let set: WatchSet? = {
                guard let item else { return nil }
                let idx = setNumber - 1
                if item.sets.indices.contains(idx) {
                    return item.sets[idx]
                }
                return WatchFlow.nextUndoneSet(in: item)
            }()
            if let item, let set {
                let wText = watchSetDisplayWeight(item: item, set: set, unit: state.unit)
                let line = "\(wText) × \(set.r)"
                let a11y = String(
                    format: NSLocalizedString("next_set_format", comment: ""),
                    itemName,
                    setNumber,
                    totalSets
                )
                // In a superset the next set belongs to another exercise: say which.
                let logged = state.items.first { $0.sets.contains { $0.u == ref } }
                return (line, a11y, false, logged?.u == item.u ? nil : item.name)
            }
            return (itemName, itemName, true, nil)
        case .exercise(let name):
            let a11y = String(format: NSLocalizedString("next_exercise_format", comment: ""), name)
            return (name, a11y, true, nil)
        case .rate(let name):
            return (name, name, true, nil)
        case .overall:
            let title = store.label("overall_title", fallback: "overall_title")
            return (title, title, true, nil)
        }
    }

    private func syncTotalDuration() {
        let remaining = max(1, endDate.timeIntervalSinceNow)
        if let serverTotal = store.viewState.restTotal, serverTotal > 0 {
            totalDuration = max(serverTotal, remaining)
        } else {
            totalDuration = remaining
        }
    }
}

// MARK: - Last set rating (with or without running rest)

struct LastSetRatingView: View {
    @ObservedObject var store: WatchStore
    let item: WatchItem
    var restUntil: Double? = nil
    let isLocked: Bool
    let onSelect: (String) -> Void
    let onSkip: () -> Void

    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    private var isSuperset: Bool {
        guard let g = item.g, let ge = item.ge else { return false }
        return ge > g
    }

    private var subtitleText: String {
        let repsLeft = store.label("reps_left", fallback: "reps_left")
        if isSuperset {
            return "\(item.name) · \(repsLeft)"
        }
        return repsLeft
    }

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 4) {
                VStack(spacing: 1) {
                    Text(store.label("rate_title", fallback: "rate_title"))
                        .font(.system(size: 14, weight: .bold).width(.condensed))
                        .foregroundStyle(isLuminanceReduced ? .white.opacity(0.65) : .white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)

                    Text(subtitleText)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.55) : GPTheme.quiet)
                        .lineLimit(isSuperset ? 2 : 1)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)
                        .multilineTextAlignment(.center)
                }
                .padding(.horizontal, 6)

                QuarterRatingGrid(
                    options: watchRirOptions(store: store),
                    numeric: true,
                    disabled: isLocked,
                    screenWidth: geo.size.width,
                    onSelect: onSelect
                )
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .corner {
            if let restUntil {
                HStack(spacing: 4) {
                    TimelineView(.periodic(from: .now, by: isLuminanceReduced ? 60.0 : 1.0)) { context in
                        let refDate = store.viewState.paused ? Date(timeIntervalSince1970: (store.viewState.pausedAt ?? context.date.timeIntervalSince1970 * 1000.0) / 1000.0) : context.date
                        let rem = max(0, Int(ceil(Date(timeIntervalSince1970: restUntil / 1000.0).timeIntervalSince(refDate))))
                        Text(isLuminanceReduced ? "\(rem / 60):--" : watchFormatDuration(rem))
                            .font(.system(size: 13, weight: .bold).monospacedDigit())
                            .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.lime)
                            .lineLimit(1)
                            .minimumScaleFactor(0.45)
                            .allowsTightening(true)
                    }
                    if store.viewState.paused {
                        Text(store.label("paused", fallback: "paused_badge"))
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.lime)
                            .lineLimit(1)
                            .minimumScaleFactor(0.45)
                            .allowsTightening(true)
                    }
                    Button(action: { SwipeGuard.press(onSkip) }) {
                        Image(systemName: "xmark")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundStyle(GPTheme.quiet)
                            .frame(minWidth: 44, minHeight: 30)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(TapStyle())
                    .disabled(isLocked)
                    .accessibilityLabel(store.label("skip_rating", fallback: "skip_rating"))
                }
            } else {
                Button(action: { SwipeGuard.press(onSkip) }) {
                    Text(store.label("skip_btn", fallback: "skip_button"))
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(GPTheme.quiet)
                        .lineLimit(1)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)
                        .frame(minWidth: 44, minHeight: 30, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(TapStyle())
                .disabled(isLocked)
            }
        }
    }
}

// MARK: - Overall workout rating

struct OverallRatingView: View {
    @ObservedObject var store: WatchStore
    var onBack: (() -> Void)? = nil
    let onSelect: (String) -> Void

    @Environment(\.isLuminanceReduced) private var isLuminanceReduced
    @State private var locked = true
    @State private var hasAppeared = false

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 6) {
                Text(store.label("overall_title", fallback: "overall_title"))
                    .font(.system(size: 15, weight: .bold).width(.condensed))
                    .foregroundStyle(isLuminanceReduced ? .white.opacity(0.65) : .white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .padding(.horizontal, 6)

                QuarterRatingGrid(
                    options: watchOverallOptions(store: store),
                    numeric: false,
                    disabled: locked,
                    screenWidth: geo.size.width
                ) { feel in
                    guard !locked else { return }
                    locked = true
                    onSelect(feel)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .corner {
            if let onBack {
                Button(action: onBack) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(GPTheme.quiet)
                        .frame(minWidth: 44, minHeight: 30, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(TapStyle())
                .accessibilityLabel(store.label("back", fallback: "back_button"))
            } else {
                HeartRateBadge(store: store)
            }
        }
        .onAppear { locked = true }
        .task(id: locked) {
            guard locked else { return }
            let delay: Duration = hasAppeared ? .seconds(2) : .milliseconds(700)
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            hasAppeared = true
            locked = false
        }
        .onChange(of: store.saveErrorCount) { _, _ in
            locked = false
        }
    }
}
