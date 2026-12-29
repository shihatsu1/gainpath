import SwiftUI

private let gpBackground = Color(red: 12.0 / 255.0, green: 21.0 / 255.0, blue: 18.0 / 255.0)
private let gpSurface = Color(red: 22.0 / 255.0, green: 34.0 / 255.0, blue: 30.0 / 255.0)
private let gpLime = Color(red: 198.0 / 255.0, green: 242.0 / 255.0, blue: 78.0 / 255.0)
private let gpInk = Color(red: 12.0 / 255.0, green: 21.0 / 255.0, blue: 18.0 / 255.0)
private let gpMuted = Color(white: 0.72)

private struct FeelOption: Identifiable {
    let id: String
    let labelKey: String
    let fallback: String
}

private let rirOptions: [FeelOption] = [
    FeelOption(id: "easy", labelKey: "r5", fallback: "feel_easy"),
    FeelOption(id: "good", labelKey: "r34", fallback: "feel_good"),
    FeelOption(id: "hard", labelKey: "r12", fallback: "feel_hard"),
    FeelOption(id: "max", labelKey: "r0", fallback: "feel_max")
]

private let overallOptions: [FeelOption] = [
    FeelOption(id: "easy", labelKey: "o_easy", fallback: "ov_easy"),
    FeelOption(id: "good", labelKey: "o_good", fallback: "ov_good"),
    FeelOption(id: "hard", labelKey: "o_hard", fallback: "ov_hard"),
    FeelOption(id: "max", labelKey: "o_max", fallback: "ov_max")
]

struct ContentView: View {
    @ObservedObject var store: WatchStore

    var body: some View {
        ZStack(alignment: .topTrailing) {
            gpBackground.ignoresSafeArea()

            if store.unsupportedVersion {
                VStack(spacing: 8) {
                    Image(systemName: "arrow.triangle.2.circlepath")
                        .font(.title3)
                        .foregroundStyle(gpLime)
                    Text(NSLocalizedString("update_gainpath", comment: ""))
                        .font(.headline)
                        .multilineTextAlignment(.center)
                }
                .padding()
            } else {
                screenBody
            }

            if store.pendingCount > 0 {
                Image(systemName: "icloud.slash")
                    .font(.caption2)
                    .foregroundStyle(gpLime)
                    .padding(.top, 4)
                    .padding(.trailing, 8)
                    .accessibilityLabel(
                        store.formatLabel(
                            "pending_a11y",
                            fallback: "pending_sync_a11y",
                            args: ["n": String(store.pendingCount)]
                        ).replacingOccurrences(of: "%d", with: String(store.pendingCount))
                    )
            }
            if let saveError = store.saveError {
                Text(saveError)
                    .font(.caption2)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(Color.red.opacity(0.85), in: RoundedRectangle(cornerRadius: 6))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                    .padding(.bottom, 2)
                    .allowsHitTesting(false)
            }
        }
        .foregroundStyle(.white)
    }

    @ViewBuilder
    private var screenBody: some View {
        let viewID = WatchFlow.screenIdentity(for: store.screen, wid: store.viewState.wid)
        switch store.screen {
        case .waiting:
            StatusMessageView(
                icon: "iphone",
                title: store.label("waiting", fallback: "waiting_message"),
                subtitle: nil
            )
            .id(viewID)
        case .waitingPhone:
            StatusMessageView(
                icon: "iphone",
                title: store.label("waiting_phone", fallback: "waiting_phone"),
                subtitle: nil
            )
            .id(viewID)
        case .onPhone(let item):
            StatusMessageView(
                icon: "iphone.and.arrow.forward",
                title: store.label("on_phone", fallback: "continue_on_phone"),
                subtitle: item?.name
            )
            .id(viewID)
        case .ask(let machine):
            MachineBaseView(store: store, machine: machine)
                .id(viewID)
        case .first(let item, let first):
            FirstWeightView(store: store, item: item, first: first)
                .id(viewID)
        case .set(let item, let set):
            SetEntryView(store: store, item: item, set: set)
                .id(viewID)
        case .hold(let item, let set):
            HoldEntryView(store: store, item: item, set: set)
                .id(viewID)
        case .rest(let until, let ref, let rateItem, let next):
            RestTimerView(
                store: store,
                until: until,
                ref: ref,
                rateItem: rateItem,
                next: next
            )
            .id(viewID)
        case .rate(let item):
            RateView(
                store: store,
                title: item.name,
                prompt: store.label("rate_q", fallback: "rate_prompt"),
                options: rirOptions,
                onSelect: { feel in store.rateItem(item, feel: feel) },
                onSkip: { store.rateItem(item, feel: nil) }
            )
            .id(viewID)
        case .overall:
            RateView(
                store: store,
                title: store.label("overall_title", fallback: "overall_title"),
                prompt: store.label("overall_q", fallback: "overall_prompt"),
                options: overallOptions,
                onSelect: { feel in store.finishWorkout(feel: feel) }
            )
            .id(viewID)
        case .finished:
            StatusMessageView(
                icon: "checkmark.circle.fill",
                title: store.isConfirmedSaved
                    ? store.label("saved", fallback: "saved_confirmed")
                    : store.label("saved_on_watch", fallback: "saved_on_watch"),
                subtitle: nil
            )
            .id(viewID)
        }
    }
}

private struct StatusMessageView: View {
    let icon: String
    let title: String
    let subtitle: String?

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: icon)
                .font(.title3)
                .foregroundStyle(gpLime)
                .accessibilityHidden(true)
            Text(title)
                .font(.headline)
                .multilineTextAlignment(.center)
                .minimumScaleFactor(0.8)
            if let subtitle, !subtitle.isEmpty {
                Text(subtitle)
                    .font(.footnote)
                    .foregroundStyle(gpMuted)
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
            }
        }
        .padding(.horizontal, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

@MainActor
private func watchStepperButton(
    systemName: String,
    label: String,
    tall: Bool = false,
    action: @escaping () -> Void
) -> some View {
    Button(action: action) {
        Image(systemName: systemName)
            .font(.caption.weight(.bold))
            .frame(width: 44, height: tall ? 44 : 38)
            .background(gpSurface, in: RoundedRectangle(cornerRadius: 8))
            .frame(width: 44, height: tall ? 44 : 41)
            .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .frame(width: 44, height: tall ? 44 : 38)
    .accessibilityLabel(label)
}

private func watchSpokenDuration(_ seconds: Int) -> String {
    let clamped = max(0, seconds)
    let formatter = DateComponentsFormatter()
    formatter.allowedUnits = clamped >= 60 ? [.minute, .second] : [.second]
    formatter.unitsStyle = .full
    formatter.zeroFormattingBehavior = .dropLeading
    return formatter.string(from: TimeInterval(clamped)) ?? watchFormatDuration(clamped)
}

private struct SetEntryView: View {
    @ObservedObject var store: WatchStore
    let item: WatchItem
    let set: WatchSet

    enum Field {
        case weight
        case reps
    }

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @FocusState private var focused: Field?
    @State private var draft = WatchFlow.SetDraft(shownWeight: 0, opts: [], reps: 0, unit: "kg")
    @State private var crownWeight: Double = 0
    @State private var crownReps: Double = 0
    @State private var syncingDraft: Bool = false
    @State private var logLocked: Bool = true

    private var useLargeLayout: Bool {
        dynamicTypeSize >= .xxLarge
    }

    private var shownWeight: Double {
        if !item.opts.isEmpty {
            return item.opts[min(max(0, draft.weightIndex), item.opts.count - 1)]
        }
        return max(0, set.w - item.base)
    }

    private var setNumberText: String {
        let idx = (item.sets.firstIndex(where: { $0.u == set.u }) ?? 0) + 1
        let total = item.sets.count
        let raw = store.formatLabel(
            "set_of",
            fallback: "set_progress",
            args: ["i": String(idx), "n": String(total)]
        )
        let base = raw.contains("%d")
            ? String(format: NSLocalizedString("set_progress", comment: ""), idx, total)
            : raw
        if let hr = store.workout.heartRateBPM {
            let hrText = store.formatLabel("bpm", fallback: "hr_format", args: ["n": String(Int(hr.rounded()))])
            let hrDisplay = hrText.contains("%d")
                ? String(format: NSLocalizedString("hr_format", comment: ""), Int(hr.rounded()))
                : hrText
            return "\(base) · \(hrDisplay)"
        }
        return base
    }

    private var weightDisplay: String {
        if let wl = set.wl, !wl.isEmpty {
            return wl
        }
        let formatted = formatNumber(shownWeight)
        return "\(formatted) \(store.viewState.unit)"
    }

    var body: some View {
        let scrollLayout = ScrollView {
            VStack(spacing: 6) {
                headerContent
                controlsContent
            }
            .padding(.horizontal, 4)
            .padding(.bottom, 6)
        }
        .safeAreaInset(edge: .bottom) {
            logButton
                .padding(.horizontal, 4)
                .padding(.top, 4)
                .background(gpBackground.opacity(0.95))
        }

        Group {
            if useLargeLayout {
                scrollLayout
            } else {
                ViewThatFits(in: .vertical) {
                    VStack(spacing: 3) {
                        headerContent
                        controlsContent
                        logButton
                    }
                    .padding(.horizontal, 4)

                    scrollLayout
                }
            }
        }
        .onAppear {
            initializeValues()
            logLocked = true
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 700_000_000)
                logLocked = false
            }
        }
        .onChange(of: set.w) { _, _ in syncDraftFromServer() }
        .onChange(of: set.r) { _, _ in syncDraftFromServer() }
        .onChange(of: item.opts) { _, _ in syncDraftFromServer() }
        .onChange(of: store.viewState.unit) { _, _ in syncDraftFromServer() }
        .onChange(of: store.saveErrorCount) { _, _ in
            logLocked = false
        }
    }

    @ViewBuilder
    private var headerContent: some View {
        Text(item.name)
            .font(.caption.weight(.semibold))
            .lineLimit(useLargeLayout ? 2 : 1)
            .minimumScaleFactor(0.8)
            .truncationMode(.middle)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .accessibilityLabel(item.name)

        Text(setNumberText)
            .font(.caption2)
            .foregroundStyle(gpMuted)
            .lineLimit(useLargeLayout ? nil : 1)
            .minimumScaleFactor(useLargeLayout ? 1.0 : 0.8)
            .multilineTextAlignment(.center)
    }

    @ViewBuilder
    private var controlsContent: some View {
        if item.opts.isEmpty {
            HStack(spacing: 6) {
                Text(weightDisplay)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(gpMuted)
                    .accessibilityLabel(
                        store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": weightDisplay])
                            .replacingOccurrences(of: "%@", with: weightDisplay)
                    )
            }
            .frame(minHeight: useLargeLayout ? 44 : 38)
        } else {
            valueStepperRow(
                value: weightDisplay,
                isFocused: focused == .weight,
                minusLabel: store.label("dec_w", fallback: "decrease_weight"),
                plusLabel: store.label("inc_w", fallback: "increase_weight"),
                onFocus: { focused = .weight },
                onMinus: { stepWeight(-1) },
                onPlus: { stepWeight(1) }
            )
            .focusable()
            .focused($focused, equals: .weight)
            .digitalCrownRotation(
                $crownWeight,
                from: 0,
                through: Double(max(0, item.opts.count - 1)),
                by: 1,
                sensitivity: .medium,
                isContinuous: false,
                isHapticFeedbackEnabled: true
            )
            .onChange(of: crownWeight) { _, newValue in
                guard !syncingDraft else { return }
                draft.touchWeight(index: Int(newValue.rounded()))
            }
        }

        valueStepperRow(
            value: "\(draft.reps) \(store.label("reps", fallback: "reps_short"))",
            isFocused: focused == .reps,
            minusLabel: store.label("dec_r", fallback: "decrease_reps"),
            plusLabel: store.label("inc_r", fallback: "increase_reps"),
            onFocus: { focused = .reps },
            onMinus: { stepReps(-1) },
            onPlus: { stepReps(1) }
        )
        .focusable()
        .focused($focused, equals: .reps)
        .digitalCrownRotation(
            $crownReps,
            from: 0,
            through: 100,
            by: 1,
            sensitivity: .medium,
            isContinuous: false,
            isHapticFeedbackEnabled: true
        )
        .onChange(of: crownReps) { _, newValue in
            guard !syncingDraft else { return }
            draft.touchReps(Int(newValue.rounded()))
        }
    }

    private var logButton: some View {
        Button {
            guard !logLocked else { return }
            logLocked = true
            let storedWeight = item.opts.isEmpty ? set.w : (shownWeight + item.base)
            store.logSet(item: item, set: set, weight: storedWeight, reps: draft.reps)
        } label: {
            Text(store.label("log", fallback: "log_button"))
                .font(.headline)
                .foregroundStyle(gpInk)
                .frame(maxWidth: .infinity)
                .frame(minHeight: useLargeLayout ? 44 : 38)
        }
        .buttonStyle(.borderedProminent)
        .tint(gpLime)
        .disabled(logLocked)
        .accessibilityLabel(store.label("log", fallback: "log_button"))
    }

    private func valueStepperRow(
        value: String,
        isFocused: Bool,
        minusLabel: String,
        plusLabel: String,
        onFocus: @escaping () -> Void,
        onMinus: @escaping () -> Void,
        onPlus: @escaping () -> Void
    ) -> some View {
        HStack(spacing: 4) {
            watchStepperButton(systemName: "minus", label: minusLabel, tall: useLargeLayout, action: onMinus)

            Button(action: onFocus) {
                Text(value)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(useLargeLayout ? nil : 1)
                    .minimumScaleFactor(useLargeLayout ? 1.0 : 0.72)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity, minHeight: useLargeLayout ? 44 : 38)
            }
            .buttonStyle(.plain)
            .background {
                RoundedRectangle(cornerRadius: 8)
                    .fill(gpSurface)
                    .overlay {
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(isFocused ? gpLime : Color.clear, lineWidth: 1.5)
                    }
            }

            watchStepperButton(systemName: "plus", label: plusLabel, tall: useLargeLayout, action: onPlus)
        }
    }

    private func initializeValues() {
        syncingDraft = true
        let initialShown = set.w - item.base
        draft = WatchFlow.SetDraft(shownWeight: initialShown, opts: item.opts, reps: set.r, unit: store.viewState.unit)
        crownWeight = Double(draft.weightIndex)
        crownReps = Double(draft.reps)
        focused = item.opts.isEmpty ? .reps : .weight
        Task { @MainActor in
            syncingDraft = false
        }
    }

    private func syncDraftFromServer() {
        syncingDraft = true
        let shown = set.w - item.base
        draft.syncFromServer(shownWeight: shown, opts: item.opts, reps: set.r, unit: store.viewState.unit)
        crownWeight = Double(draft.weightIndex)
        crownReps = Double(draft.reps)
        Task { @MainActor in
            syncingDraft = false
        }
    }

    private func stepWeight(_ delta: Int) {
        guard !item.opts.isEmpty else { return }
        focused = .weight
        syncingDraft = true
        draft.touchWeight(index: draft.weightIndex + delta)
        crownWeight = Double(draft.weightIndex)
        Task { @MainActor in
            syncingDraft = false
        }
    }

    private func stepReps(_ delta: Int) {
        focused = .reps
        syncingDraft = true
        draft.touchReps(draft.reps + delta)
        crownReps = Double(draft.reps)
        Task { @MainActor in
            syncingDraft = false
        }
    }

    private func formatNumber(_ value: Double) -> String {
        if value.rounded() == value {
            return String(Int(value))
        }
        return String(format: "%.1f", value)
    }
}

private func watchFormatDuration(_ seconds: Int) -> String {
    let s = max(0, seconds)
    return String(format: "%d:%02d", s / 60, s % 60)
}

private func watchFormatNumber(_ value: Double) -> String {
    if value.rounded() == value {
        return String(Int(value))
    }
    return String(format: "%.1f", value)
}

private struct HoldEntryView: View {
    @ObservedObject var store: WatchStore
    let item: WatchItem
    let set: WatchSet

    enum Field {
        case weight
        case secs
    }

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @FocusState private var focused: Field?
    @State private var displayOpts: [Double] = []
    @State private var weightIndex: Int = 0
    @State private var selectedWeight: Double?
    @State private var selectedWeightUnit: String?
    @State private var crownWeight: Double = 0
    @State private var crownSecs: Double = 1
    @State private var lastSentCrownSecs: Int?
    @State private var syncing: Bool = false
    @State private var actionLocked: Bool = true

    private var useLargeLayout: Bool {
        dynamicTypeSize >= .xxLarge
    }

    private var shownOpts: [Double] {
        item.opts.isEmpty ? [] : (displayOpts.isEmpty ? item.opts : displayOpts)
    }

    private var activeTimer: WatchHoldTimer? {
        guard let t = store.holdTimer, t.wid == store.viewState.wid, t.set == set.u else { return nil }
        return t
    }

    private var isRunning: Bool {
        activeTimer?.startedAt != nil
    }

    private var stoppedSecs: Int? {
        guard !isRunning else { return nil }
        return activeTimer?.secs
    }

    private var shownWeight: Double {
        let opts = shownOpts
        if !opts.isEmpty {
            return opts[min(max(0, weightIndex), opts.count - 1)]
        }
        return max(0, set.w - item.base)
    }

    private var weightDisplay: String {
        if let wl = set.wl, !wl.isEmpty {
            return wl
        }
        return "\(watchFormatNumber(shownWeight)) \(store.viewState.unit)"
    }

    private var setNumberText: String {
        let idx = (item.sets.firstIndex(where: { $0.u == set.u }) ?? 0) + 1
        let total = item.sets.count
        let raw = store.formatLabel(
            "set_of",
            fallback: "set_progress",
            args: ["i": String(idx), "n": String(total)]
        )
        let base = raw.contains("%d")
            ? String(format: NSLocalizedString("set_progress", comment: ""), idx, total)
            : raw
        if let best = item.best, best > 0 {
            let bestFmt = watchFormatDuration(best)
            let bRaw = store.formatLabel("hold_best", fallback: "hold_best", args: ["t": bestFmt])
                .replacingOccurrences(of: "%@", with: bestFmt)
            return "\(base) · \(bRaw)"
        }
        return base
    }

    var body: some View {
        Group {
            if let startedAt = activeTimer?.startedAt {
                TimelineView(.periodic(from: .now, by: 0.25)) { context in
                    let elapsed = max(0, Int(floor(context.date.timeIntervalSince1970 - startedAt / 1000.0)))
                    let stopButton = Button {
                        guard !actionLocked else { return }
                        let nowSecs = WatchFlow.clampHoldSeconds(Int(round(Date().timeIntervalSince1970 - startedAt / 1000.0)))
                        store.stopHold(item: item, set: set, secs: nowSecs, weight: item.opts.isEmpty ? nil : shownWeight) {
                            syncing = true
                            crownSecs = Double(nowSecs)
                            lastSentCrownSecs = nowSecs
                            focused = .secs
                            Task { @MainActor in syncing = false }
                        }
                    } label: {
                        Text(store.label("hold_stop", fallback: "hold_stop"))
                            .font(.headline)
                            .foregroundStyle(gpInk)
                            .frame(maxWidth: .infinity)
                            .frame(minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(gpLime)
                    .disabled(actionLocked)

                    let timerText = Text(watchFormatDuration(elapsed))
                        .font(.system(.title, design: .monospaced).weight(.bold))
                        .foregroundStyle(gpLime)
                        .accessibilityLabel(store.label("hold_timer_a11y", fallback: "hold_timer_a11y"))
                        .accessibilityValue(watchSpokenDuration(elapsed))
                        .onChange(of: elapsed) { _, secs in
                            if let best = item.best, best > 0, secs > best, activeTimer?.bestAlerted != true {
                                store.markHoldBestAlerted(item: item, set: set)
                            }
                        }

                    let runningScroll = ScrollView {
                        VStack(spacing: 6) {
                            holdHeader
                            timerText
                        }
                        .padding(.horizontal, 4)
                        .padding(.bottom, 6)
                    }
                    .safeAreaInset(edge: .bottom) {
                        stopButton
                            .padding(.horizontal, 4)
                            .padding(.top, 4)
                            .background(gpBackground.opacity(0.95))
                    }

                    if useLargeLayout {
                        runningScroll
                    } else {
                        ViewThatFits(in: .vertical) {
                            VStack(spacing: 4) {
                                holdHeader
                                timerText
                                stopButton
                            }
                            .padding(.horizontal, 4)

                            runningScroll
                        }
                    }
                }
            } else if let secs = stoppedSecs {
                let logBtn = Button {
                    guard !actionLocked, secs >= 1 else { return }
                    actionLocked = true
                    let storedWeight = item.opts.isEmpty ? set.w : (shownWeight + item.base)
                    store.logHoldSet(item: item, set: set, fallbackWeight: storedWeight, fallbackSecs: secs)
                } label: {
                    Text(store.label("log", fallback: "log_button"))
                        .font(.headline)
                        .foregroundStyle(gpInk)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: useLargeLayout ? 44 : 38)
                }
                .buttonStyle(.borderedProminent)
                .tint(gpLime)
                .disabled(actionLocked || secs < 1)

                let againBtn = Button {
                    guard !actionLocked else { return }
                    store.resetHold(item: item, set: set)
                } label: {
                    Text(store.label("hold_again", fallback: "hold_again"))
                        .font(.footnote.weight(.semibold))
                        .frame(maxWidth: useLargeLayout ? .infinity : nil, minHeight: useLargeLayout ? 44 : 38)
                }
                .buttonStyle(.bordered)
                .tint(gpSurface)
                .disabled(actionLocked)

                let secsRow = HStack(spacing: 4) {
                    watchStepperButton(
                        systemName: "minus",
                        label: store.label("dec_s", fallback: "decrease_seconds"),
                        tall: useLargeLayout
                    ) { stepSecs(-1) }

                    Button { focused = .secs } label: {
                        Text(watchFormatDuration(secs))
                            .font(.system(.title3, design: .monospaced).weight(.bold))
                            .foregroundStyle(gpLime)
                            .lineLimit(1)
                            .minimumScaleFactor(useLargeLayout ? 1.0 : 0.72)
                            .frame(maxWidth: .infinity, minHeight: useLargeLayout ? 44 : 38)
                    }
                    .buttonStyle(.plain)
                    .background {
                        RoundedRectangle(cornerRadius: 8)
                            .fill(gpSurface)
                            .overlay {
                                RoundedRectangle(cornerRadius: 8)
                                    .stroke(focused == .secs ? gpLime : Color.clear, lineWidth: 1.5)
                            }
                    }
                    .accessibilityLabel(store.label("hold_timer_a11y", fallback: "hold_timer_a11y"))
                    .accessibilityValue(watchSpokenDuration(secs))

                    watchStepperButton(
                        systemName: "plus",
                        label: store.label("inc_s", fallback: "increase_seconds"),
                        tall: useLargeLayout
                    ) { stepSecs(1) }
                }
                .focusable()
                .focused($focused, equals: .secs)
                .digitalCrownRotation(
                    $crownSecs,
                    from: 1,
                    through: Double(WatchFlow.maxHoldSeconds),
                    by: 1,
                    sensitivity: .medium,
                    isContinuous: false,
                    isHapticFeedbackEnabled: true
                )
                .onChange(of: crownSecs) { _, newValue in
                    guard !syncing else { return }
                    if let clamped = WatchFlow.crownHoldEdit(newValue: newValue, lastSent: lastSentCrownSecs) {
                        lastSentCrownSecs = clamped
                        store.adjustHold(item: item, set: set, secs: clamped, weight: item.opts.isEmpty ? nil : shownWeight)
                    }
                }

                let stoppedScroll = ScrollView {
                    VStack(spacing: 6) {
                        holdHeader
                        holdWeightRow
                        secsRow
                        againBtn
                    }
                    .padding(.horizontal, 4)
                    .padding(.bottom, 6)
                }
                .safeAreaInset(edge: .bottom) {
                    logBtn
                        .padding(.horizontal, 4)
                        .padding(.top, 4)
                        .background(gpBackground.opacity(0.95))
                }

                if useLargeLayout {
                    stoppedScroll
                } else {
                    ViewThatFits(in: .vertical) {
                        VStack(spacing: 4) {
                            holdHeader
                            holdWeightRow
                            secsRow
                            HStack(spacing: 6) {
                                againBtn
                                logBtn
                            }
                        }
                        .padding(.horizontal, 4)

                        stoppedScroll
                    }
                }
            } else {
                let startBtn = Button {
                    guard !actionLocked, !store.isSavingHold, !isRunning else { return }
                    store.startHold(item: item, set: set, weight: item.opts.isEmpty ? nil : shownWeight)
                } label: {
                    Text(store.label("hold_start", fallback: "hold_start"))
                        .font(.headline)
                        .foregroundStyle(gpInk)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 46)
                }
                .buttonStyle(.borderedProminent)
                .tint(gpLime)
                .disabled(actionLocked || store.isSavingHold || isRunning)

                let readyScroll = ScrollView {
                    VStack(spacing: 6) {
                        holdHeader
                        holdWeightRow
                    }
                    .padding(.horizontal, 4)
                    .padding(.bottom, 6)
                }
                .safeAreaInset(edge: .bottom) {
                    startBtn
                        .padding(.horizontal, 4)
                        .padding(.top, 4)
                        .background(gpBackground.opacity(0.95))
                }

                if useLargeLayout {
                    readyScroll
                } else {
                    ViewThatFits(in: .vertical) {
                        VStack(spacing: 4) {
                            holdHeader
                            holdWeightRow
                            Spacer(minLength: 2)
                            startBtn
                        }
                        .padding(.horizontal, 4)

                        readyScroll
                    }
                }
            }
        }
        .onAppear {
            syncing = true
            reconcileWeight(savedWeight: activeTimer?.weight, savedUnit: activeTimer?.unit)
            if let s = stoppedSecs {
                let clamped = WatchFlow.clampHoldSeconds(s)
                crownSecs = Double(clamped)
                lastSentCrownSecs = clamped
                focused = .secs
            } else {
                lastSentCrownSecs = nil
                focused = item.opts.isEmpty ? nil : .weight
            }
            Task { @MainActor in syncing = false }
            actionLocked = true
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 700_000_000)
                actionLocked = false
            }
        }
        .onChange(of: set.w) { _, _ in
            syncing = true
            reconcileWeight(savedWeight: selectedWeight ?? activeTimer?.weight, savedUnit: selectedWeightUnit ?? activeTimer?.unit)
            Task { @MainActor in syncing = false }
        }
        .onChange(of: item.opts) { _, _ in
            syncing = true
            reconcileWeight(savedWeight: selectedWeight ?? activeTimer?.weight, savedUnit: selectedWeightUnit ?? activeTimer?.unit)
            Task { @MainActor in syncing = false }
        }
        .onChange(of: store.viewState.unit) { _, _ in
            syncing = true
            reconcileWeight(savedWeight: selectedWeight ?? activeTimer?.weight, savedUnit: selectedWeightUnit ?? activeTimer?.unit)
            Task { @MainActor in syncing = false }
        }
        .onChange(of: stoppedSecs) { _, newSecs in
            guard let s = newSecs else { return }
            syncing = true
            crownSecs = Double(WatchFlow.clampHoldSeconds(s))
            Task { @MainActor in syncing = false }
        }
        .onChange(of: store.saveErrorCount) { _, _ in
            actionLocked = false
            syncing = true
            reconcileWeight(savedWeight: activeTimer?.weight, savedUnit: activeTimer?.unit)
            if let s = stoppedSecs {
                let clamped = WatchFlow.clampHoldSeconds(s)
                crownSecs = Double(clamped)
                lastSentCrownSecs = clamped
            } else {
                lastSentCrownSecs = nil
            }
            Task { @MainActor in syncing = false }
        }
    }

    @ViewBuilder
    private var holdHeader: some View {
        Text(item.name)
            .font(.caption.weight(.semibold))
            .lineLimit(useLargeLayout ? 2 : 1)
            .minimumScaleFactor(0.8)
            .truncationMode(.middle)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .accessibilityLabel(item.name)

        Text(setNumberText)
            .font(.caption2)
            .foregroundStyle(gpMuted)
            .lineLimit(useLargeLayout ? nil : 1)
            .minimumScaleFactor(useLargeLayout ? 1.0 : 0.78)
            .multilineTextAlignment(.center)
    }

    @ViewBuilder
    private var holdWeightRow: some View {
        if !item.opts.isEmpty && !isRunning {
            HStack(spacing: 4) {
                watchStepperButton(
                    systemName: "minus",
                    label: store.label("dec_w", fallback: "decrease_weight"),
                    tall: useLargeLayout
                ) { stepWeight(-1) }

                Button { focused = .weight } label: {
                    Text(weightDisplay)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(useLargeLayout ? nil : 1)
                        .minimumScaleFactor(useLargeLayout ? 1.0 : 0.72)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity, minHeight: useLargeLayout ? 44 : 38)
                }
                .buttonStyle(.plain)
                .background {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(gpSurface)
                        .overlay {
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(focused == .weight ? gpLime : Color.clear, lineWidth: 1.5)
                        }
                }
                .accessibilityLabel(
                    store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": weightDisplay])
                        .replacingOccurrences(of: "%@", with: weightDisplay)
                )

                watchStepperButton(
                    systemName: "plus",
                    label: store.label("inc_w", fallback: "increase_weight"),
                    tall: useLargeLayout
                ) { stepWeight(1) }
            }
            .focusable()
            .focused($focused, equals: .weight)
            .digitalCrownRotation(
                $crownWeight,
                from: 0,
                through: Double(max(0, shownOpts.count - 1)),
                by: 1,
                sensitivity: .medium,
                isContinuous: false,
                isHapticFeedbackEnabled: true
            )
            .onChange(of: crownWeight) { _, newValue in
                guard !syncing else { return }
                let opts = shownOpts
                setWeightIndex(min(max(0, Int(newValue.rounded())), max(0, opts.count - 1)))
            }
        }
    }

    private func reconcileWeight(savedWeight: Double?, savedUnit: String?) {
        let sel = WatchFlow.resolveHoldWeights(
            savedWeight: savedWeight,
            savedUnit: savedUnit,
            fallbackWeight: set.w - item.base,
            opts: item.opts,
            currentUnit: store.viewState.unit
        )
        displayOpts = sel.options
        weightIndex = sel.index
        crownWeight = Double(sel.index)
        // Without a choice of the user's own, keep following the iPhone.
        selectedWeight = savedWeight == nil ? nil : sel.weight
        selectedWeightUnit = savedWeight == nil ? nil : sel.unit
    }

    private func setWeightIndex(_ nextIdx: Int) {
        let opts = shownOpts
        guard !opts.isEmpty else { return }
        let clamped = min(max(0, nextIdx), opts.count - 1)
        let w = opts[clamped]
        let sel = WatchFlow.resolveHoldWeights(
            savedWeight: w,
            savedUnit: store.viewState.unit,
            fallbackWeight: set.w - item.base,
            opts: item.opts,
            currentUnit: store.viewState.unit
        )
        displayOpts = sel.options
        weightIndex = sel.index
        crownWeight = Double(sel.index)
        selectedWeight = sel.weight
        selectedWeightUnit = sel.unit
        store.updateHoldWeight(item: item, set: set, weight: w)
    }

    private func stepWeight(_ delta: Int) {
        guard !shownOpts.isEmpty else { return }
        focused = .weight
        syncing = true
        setWeightIndex(weightIndex + delta)
        Task { @MainActor in syncing = false }
    }

    private func stepSecs(_ delta: Int) {
        focused = .secs
        lastSentCrownSecs = nil
        store.stepHold(item: item, set: set, delta: delta, weight: item.opts.isEmpty ? nil : shownWeight)
    }
}

private struct FirstWeightView: View {
    @ObservedObject var store: WatchStore
    let item: WatchItem
    let first: WatchFirstSetup

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var draft = WatchFlow.FirstWeightDraft(def: 0, opts: [], unit: "kg")
    @State private var crownIndex: Double = 0
    @State private var syncing: Bool = false
    @State private var locked: Bool = true
    @FocusState private var focused: Bool

    private var useLargeLayout: Bool {
        dynamicTypeSize >= .xxLarge
    }

    private var options: [Double] {
        draft.options.isEmpty ? [first.def] : draft.options
    }

    private var currentWeight: Double {
        draft.weight
    }

    private var weightDisplay: String {
        "\(watchFormatNumber(currentWeight)) \(store.viewState.unit)"
    }

    var body: some View {
        let header = VStack(spacing: 4) {
            Text(store.label("first_title", fallback: "first_title"))
                .font(.caption2)
                .foregroundStyle(gpMuted)
                .multilineTextAlignment(.center)
                .lineLimit(useLargeLayout ? nil : 2)

            Text(item.name)
                .font(.footnote.weight(.semibold))
                .lineLimit(useLargeLayout ? 2 : 1)
                .minimumScaleFactor(0.8)
                .truncationMode(.middle)
                .multilineTextAlignment(.center)
                .accessibilityLabel(item.name)
        }

        let picker = HStack(spacing: 4) {
            watchStepperButton(
                systemName: "minus",
                label: store.label("dec_w", fallback: "decrease_weight"),
                tall: true
            ) { step(-1) }

            Text(weightDisplay)
                .font(.subheadline.weight(.semibold))
                .lineLimit(useLargeLayout ? nil : 1)
                .minimumScaleFactor(useLargeLayout ? 1.0 : 0.72)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(gpSurface)
                        .overlay {
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(focused ? gpLime : Color.clear, lineWidth: 1.5)
                        }
                }
                .accessibilityLabel(
                    store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": weightDisplay])
                        .replacingOccurrences(of: "%@", with: weightDisplay)
                )

            watchStepperButton(
                systemName: "plus",
                label: store.label("inc_w", fallback: "increase_weight"),
                tall: true
            ) { step(1) }
        }
        .focusable()
        .focused($focused)
        .digitalCrownRotation(
            $crownIndex,
            from: 0,
            through: Double(max(0, options.count - 1)),
            by: 1,
            sensitivity: .medium,
            isContinuous: false,
            isHapticFeedbackEnabled: true
        )
        .onChange(of: crownIndex) { _, newValue in
            guard !syncing else { return }
            draft.select(index: Int(newValue.rounded()))
        }

        let saveBtn = Button {
            guard !locked else { return }
            locked = true
            let shownUnit = draft.unit
            let shownWeight = currentWeight
            let shownSets = WatchFlow.firstSets(from: first, weight: shownWeight)
            store.saveFirstWeight(item: item, weight: shownWeight, unit: shownUnit, sets: shownSets)
        } label: {
            Text(store.label("save", fallback: "save_button"))
                .font(.headline)
                .foregroundStyle(gpInk)
                .frame(maxWidth: .infinity)
                .frame(minHeight: useLargeLayout ? 44 : 38)
        }
        .buttonStyle(.borderedProminent)
        .tint(gpLime)
        .disabled(locked)

        let scrollLayout = ScrollView {
            VStack(spacing: 6) {
                header
                picker
            }
            .padding(.horizontal, 4)
            .padding(.bottom, 6)
        }
        .safeAreaInset(edge: .bottom) {
            saveBtn
                .padding(.horizontal, 4)
                .padding(.top, 4)
                .background(gpBackground.opacity(0.95))
        }

        Group {
            if useLargeLayout {
                scrollLayout
            } else {
                ViewThatFits(in: .vertical) {
                    VStack(spacing: 6) {
                        header
                        picker
                        saveBtn
                    }
                    .padding(.horizontal, 4)

                    scrollLayout
                }
            }
        }
        .onAppear {
            syncing = true
            draft = WatchFlow.FirstWeightDraft(def: first.def, opts: first.opts, unit: store.viewState.unit)
            crownIndex = Double(draft.index)
            focused = true
            Task { @MainActor in syncing = false }
            locked = true
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 700_000_000)
                locked = false
            }
        }
        .onChange(of: first.def) { _, _ in syncFromSource() }
        .onChange(of: first.opts) { _, _ in syncFromSource() }
        .onChange(of: first.sets.keys.sorted()) { _, _ in syncFromSource() }
        .onChange(of: store.viewState.unit) { _, _ in syncFromSource() }
        .onChange(of: store.saveErrorCount) { _, _ in
            locked = false
        }
    }

    private func syncFromSource() {
        syncing = true
        draft.sync(
            def: first.def,
            opts: first.opts,
            unit: store.viewState.unit,
            availableSetKeys: Array(first.sets.keys)
        )
        crownIndex = Double(draft.index)
        Task { @MainActor in syncing = false }
    }

    private func step(_ delta: Int) {
        syncing = true
        draft.select(index: draft.index + delta)
        crownIndex = Double(draft.index)
        Task { @MainActor in syncing = false }
    }
}

private struct MachineBaseView: View {
    @ObservedObject var store: WatchStore
    let machine: WatchMachineAsk

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var draft = WatchFlow.MachineBaseDraft(initial: 0, unit: "kg")
    @State private var crownValue: Double = 0
    @State private var syncing: Bool = false
    @State private var locked: Bool = true
    @FocusState private var focused: Bool

    private var useLargeLayout: Bool {
        dynamicTypeSize >= .xxLarge
    }

    private var weightDisplay: String {
        "\(draft.value) \(store.viewState.unit)"
    }

    var body: some View {
        let header = VStack(spacing: 4) {
            Text(store.label("base_title", fallback: "base_title"))
                .font(.caption2)
                .foregroundStyle(gpMuted)
                .multilineTextAlignment(.center)
                .lineLimit(useLargeLayout ? nil : 2)

            Text(machine.name)
                .font(.footnote.weight(.semibold))
                .lineLimit(useLargeLayout ? 2 : 1)
                .minimumScaleFactor(0.8)
                .truncationMode(.middle)
                .multilineTextAlignment(.center)
                .accessibilityLabel(machine.name)
        }

        let picker = HStack(spacing: 4) {
            watchStepperButton(
                systemName: "minus",
                label: store.label("dec_base", fallback: "decrease_base"),
                tall: true
            ) { step(-1) }

            Text(weightDisplay)
                .font(.subheadline.weight(.semibold))
                .lineLimit(useLargeLayout ? nil : 1)
                .minimumScaleFactor(useLargeLayout ? 1.0 : 0.72)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(gpSurface)
                        .overlay {
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(focused ? gpLime : Color.clear, lineWidth: 1.5)
                        }
                }
                .accessibilityLabel(
                    store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": weightDisplay])
                        .replacingOccurrences(of: "%@", with: weightDisplay)
                )

            watchStepperButton(
                systemName: "plus",
                label: store.label("inc_base", fallback: "increase_base"),
                tall: true
            ) { step(1) }
        }
        .focusable()
        .focused($focused)
        .digitalCrownRotation(
            $crownValue,
            from: 0,
            through: Double(WatchFlow.maxMachineBaseWeight),
            by: 1,
            sensitivity: .medium,
            isContinuous: false,
            isHapticFeedbackEnabled: true
        )
        .onChange(of: crownValue) { _, newValue in
            guard !syncing else { return }
            draft.set(Int(newValue.rounded()))
        }

        let skipBtn = Button {
            guard !locked else { return }
            locked = true
            store.saveBaseWeight(machine: machine, weight: 0)
        } label: {
            Text(store.label("skip_btn", fallback: "skip_button"))
                .font(.footnote.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: useLargeLayout ? 44 : 38)
        }
        .buttonStyle(.bordered)
        .tint(gpSurface)
        .disabled(locked)

        let saveBtn = Button {
            guard !locked else { return }
            locked = true
            store.saveBaseWeight(machine: machine, weight: Double(draft.value))
        } label: {
            Text(store.label("save", fallback: "save_button"))
                .font(.headline)
                .foregroundStyle(gpInk)
                .frame(maxWidth: .infinity, minHeight: useLargeLayout ? 44 : 38)
        }
        .buttonStyle(.borderedProminent)
        .tint(gpLime)
        .disabled(locked)

        let scrollLayout = ScrollView {
            VStack(spacing: 6) {
                header
                picker
                skipBtn
            }
            .padding(.horizontal, 4)
            .padding(.bottom, 6)
        }
        .safeAreaInset(edge: .bottom) {
            saveBtn
                .padding(.horizontal, 4)
                .padding(.top, 4)
                .background(gpBackground.opacity(0.95))
        }

        Group {
            if useLargeLayout {
                scrollLayout
            } else {
                ViewThatFits(in: .vertical) {
                    VStack(spacing: 5) {
                        header
                        picker
                        HStack(spacing: 6) {
                            skipBtn
                            saveBtn
                        }
                    }
                    .padding(.horizontal, 4)

                    scrollLayout
                }
            }
        }
        .onAppear {
            syncing = true
            draft = WatchFlow.MachineBaseDraft(initial: 0, unit: store.viewState.unit)
            crownValue = 0
            focused = true
            Task { @MainActor in syncing = false }
            locked = true
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 700_000_000)
                locked = false
            }
        }
        .onChange(of: store.viewState.unit) { _, newUnit in
            syncing = true
            draft.sync(unit: newUnit)
            crownValue = Double(draft.value)
            Task { @MainActor in syncing = false }
        }
        .onChange(of: store.saveErrorCount) { _, _ in
            locked = false
        }
    }

    private func step(_ delta: Int) {
        syncing = true
        draft.set(draft.value + delta)
        crownValue = Double(draft.value)
        Task { @MainActor in syncing = false }
    }
}

private struct RestTimerView: View {
    @ObservedObject var store: WatchStore
    let until: Double
    let ref: String
    let rateItem: WatchItem?
    let next: WatchFlow.NextTarget?

    @State private var ratingLocked = false

    private var endDate: Date {
        Date(timeIntervalSince1970: until / 1000.0)
    }

    private var nextLine: String? {
        guard let next else { return nil }
        switch next {
        case .set(let itemName, let setNumber, let totalSets, _):
            let raw = store.formatLabel(
                "next_set",
                fallback: "next_set_format",
                args: ["name": itemName, "i": String(setNumber), "n": String(totalSets)]
            )
            return raw.contains("%@")
                ? String(format: NSLocalizedString("next_set_format", comment: ""), itemName, setNumber, totalSets)
                : raw
        case .exercise(let name):
            let raw = store.formatLabel("next_ex", fallback: "next_exercise_format", args: ["name": name])
            return raw.contains("%@")
                ? String(format: NSLocalizedString("next_exercise_format", comment: ""), name)
                : raw
        case .rate(let itemName):
            return itemName
        case .overall:
            return store.label("overall_title", fallback: "overall_title")
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 6) {
                Text(store.label("rest", fallback: "rest_title"))
                    .font(.caption2)
                    .foregroundStyle(gpMuted)

                TimelineView(.periodic(from: .now, by: 1.0)) { context in
                    let remainingSecs = max(0, Int(ceil(endDate.timeIntervalSince(context.date))))
                    Text(timerInterval: context.date...max(context.date, endDate), countsDown: true)
                        .font(.system(.title, design: .monospaced).weight(.bold))
                        .foregroundStyle(gpLime)
                        .multilineTextAlignment(.center)
                        .accessibilityLabel(store.label("rest_timer_a11y", fallback: "rest_timer_a11y"))
                        .accessibilityValue(watchSpokenDuration(remainingSecs))
                }

                HStack(spacing: 6) {
                    Button {
                        store.addRest(ref: ref, secs: 15)
                    } label: {
                        Text(store.label("plus15", fallback: "add_15s"))
                            .font(.footnote.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 36)
                    }
                    .buttonStyle(.bordered)
                    .tint(gpSurface)
                    .accessibilityLabel(store.label("add15_a11y", fallback: "add_15s_a11y"))

                    Button {
                        store.skipRest(ref: ref)
                    } label: {
                        Text(store.label("skip", fallback: "skip_button"))
                            .font(.footnote.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 36)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(gpLime)
                    .foregroundStyle(gpInk)
                    .accessibilityLabel(store.label("skip", fallback: "skip_button"))
                }

                if let rateItem {
                    Text(rateItem.name)
                        .font(.footnote.weight(.semibold))
                        .lineLimit(2)
                        .multilineTextAlignment(.center)

                    Text(store.label("rate_q", fallback: "rate_prompt"))
                        .font(.caption2)
                        .foregroundStyle(gpMuted)

                    ForEach(rirOptions) { option in
                        Button {
                            guard !ratingLocked else { return }
                            ratingLocked = true
                            store.rateItem(rateItem, feel: option.id)
                        } label: {
                            Text(store.label(option.labelKey, fallback: option.fallback))
                                .font(.footnote.weight(.semibold))
                                .frame(maxWidth: .infinity, minHeight: 38)
                        }
                        .buttonStyle(.bordered)
                        .tint(gpSurface)
                        .disabled(ratingLocked)
                    }
                    Button {
                        guard !ratingLocked else { return }
                        ratingLocked = true
                        store.rateItem(rateItem, feel: nil)
                    } label: {
                        Text(store.label("skip_rating", fallback: "skip_rating"))
                            .font(.caption.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 34)
                    }
                    .buttonStyle(.bordered)
                    .tint(gpSurface)
                    .disabled(ratingLocked)
                }

                if let nextLine {
                    Text(nextLine)
                        .font(.caption2)
                        .foregroundStyle(gpMuted)
                        .lineLimit(2)
                        .multilineTextAlignment(.center)
                }
            }
            .padding(.horizontal, 6)
        }
        .task(id: until) {
            let delay = endDate.timeIntervalSinceNow
            if delay > 0 {
                try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            }
            guard !Task.isCancelled else { return }
            store.reconcileRestNow()
        }
        .onChange(of: rateItem?.u) { _, _ in
            ratingLocked = false
        }
        .onChange(of: store.saveErrorCount) { _, _ in
            ratingLocked = false
        }
    }
}

private struct RateView: View {
    @ObservedObject var store: WatchStore
    let title: String
    let prompt: String
    let options: [FeelOption]
    let onSelect: (String) -> Void
    var onSkip: (() -> Void)? = nil

    @State private var locked = true

    var body: some View {
        ScrollView {
            VStack(spacing: 6) {
                Text(title)
                    .font(.footnote.weight(.semibold))
                    .lineLimit(2)
                    .multilineTextAlignment(.center)

                Text(prompt)
                    .font(.caption2)
                    .foregroundStyle(gpMuted)
                    .multilineTextAlignment(.center)

                ForEach(options) { option in
                    Button {
                        guard !locked else { return }
                        locked = true
                        onSelect(option.id)
                    } label: {
                        Text(store.label(option.labelKey, fallback: option.fallback))
                            .font(.footnote.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 38)
                    }
                    .buttonStyle(.bordered)
                    .tint(gpSurface)
                    .disabled(locked)
                }

                if let onSkip {
                    Button {
                        guard !locked else { return }
                        locked = true
                        onSkip()
                    } label: {
                        Text(store.label("skip_rating", fallback: "skip_rating"))
                            .font(.caption.weight(.semibold))
                            .frame(maxWidth: .infinity, minHeight: 34)
                    }
                    .buttonStyle(.bordered)
                    .tint(gpSurface)
                    .disabled(locked)
                }
            }
            .padding(.horizontal, 6)
        }
        .onAppear {
            locked = true
            Task { @MainActor in
                try? await Task.sleep(nanoseconds: 700_000_000)
                locked = false
            }
        }
        .onChange(of: store.saveErrorCount) { _, _ in
            locked = false
        }
    }
}
