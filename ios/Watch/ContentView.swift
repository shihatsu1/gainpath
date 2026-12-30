import SwiftUI

struct ContentView: View {
    @ObservedObject var store: WatchStore
    @State private var page: Int = 0
    @State private var showCancelConfirm: Bool = false
    @State private var showFinishRating: Bool = false

    private var isWorkoutRunning: Bool {
        switch store.screen {
        case .waiting, .finished:
            return false
        default:
            return !store.unsupportedVersion
        }
    }

    private var currentViewID: String {
        WatchFlow.screenIdentity(for: store.screen, wid: store.viewState.wid)
    }

    var body: some View {
        Stage {
            ZStack(alignment: .top) {
                if store.unsupportedVersion {
                    StatusMessageView(
                        icon: "arrow.triangle.2.circlepath",
                        title: NSLocalizedString("update_gainpath", comment: ""),
                        subtitle: nil
                    )
                } else if isWorkoutRunning {
                    ZStack {
                        SidePager(page: $page) {
                            screenBody
                        } side: {
                            ControlsView(
                                store: store,
                                onFinish: { showFinishRating = true },
                                onCancel: { showCancelConfirm = true }
                            )
                        }
                        .opacity(showCancelConfirm || showFinishRating ? 0 : 1)
                        .allowsHitTesting(!showCancelConfirm && !showFinishRating)

                        if showCancelConfirm {
                            CancelConfirmView(
                                store: store,
                                onConfirm: {
                                    showCancelConfirm = false
                                    page = 0
                                    store.cancelWorkout()
                                },
                                onKeep: {
                                    showCancelConfirm = false
                                    page = 0
                                }
                            )
                            .background(GPTheme.background)
                        } else if showFinishRating {
                            OverallRatingView(
                                store: store,
                                onBack: {
                                    showFinishRating = false
                                    page = -1
                                }
                            ) { feel in
                                showFinishRating = false
                                page = 0
                                store.finishWorkout(feel: feel)
                            }
                            .background(GPTheme.background)
                        }
                    }
                } else {
                    screenBody
                }

                if let saveError = store.saveError {
                    Text(saveError)
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.white)
                        .lineLimit(2)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(Color.red.opacity(0.9), in: Capsule())
                        .padding(.top, 2)
                        .allowsHitTesting(false)
                }
            }
            .foregroundStyle(.white)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .onChange(of: currentViewID) { _, _ in
            page = 0
            showCancelConfirm = false
            showFinishRating = false
        }
        .onChange(of: store.controlsReturnTick) { _, _ in
            page = 0
        }
        .onChange(of: isWorkoutRunning) { _, running in
            if !running {
                page = 0
                showCancelConfirm = false
                showFinishRating = false
            }
        }
    }

    @ViewBuilder
    private var screenBody: some View {
        let viewID = currentViewID
        switch store.screen {
        case .waiting:
            StartDayView(store: store)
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
            StandaloneLastSetRatingView(store: store, item: item)
                .id(viewID)
        case .overall:
            OverallRatingView(store: store) { feel in
                store.finishWorkout(feel: feel)
            }
            .id(viewID)
        case .finished:
            FinishedView(store: store)
                .id(viewID)
        }
    }
}

// MARK: - Standalone last set rating (when no rest is running)

private struct StandaloneLastSetRatingView: View {
    @ObservedObject var store: WatchStore
    let item: WatchItem

    @State private var locked = true
    @State private var hasAppeared = false

    var body: some View {
        LastSetRatingView(
            store: store,
            item: item,
            restUntil: nil,
            isLocked: locked,
            onSelect: { feel in
                guard !locked else { return }
                locked = true
                store.rateItem(item, feel: feel)
            },
            onSkip: {
                guard !locked else { return }
                locked = true
                store.rateItem(item, feel: nil)
            }
        )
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

// MARK: - Finished screen

private struct FinishedView: View {
    @ObservedObject var store: WatchStore
    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    private var summarySets: [WatchSet] {
        if let first = store.viewState.items.first, !first.sets.isEmpty {
            return first.sets
        }
        return (0..<4).map { WatchSet(u: "fin-\($0)", t: "x", w: 0, r: 0, done: true) }
    }

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 10) {
                Spacer(minLength: 0)

                PlateBar(
                    sets: summarySets,
                    currentSetID: nil,
                    allDone: true
                )
                .padding(.horizontal, 16)

                Text(
                    store.isConfirmedSaved
                        ? store.label("saved", fallback: "saved_confirmed")
                        : store.label("saved_on_watch", fallback: "saved_on_watch")
                )
                .font(
                    store.isConfirmedSaved
                        ? .system(size: 28, weight: .black).width(.compressed)
                        : .system(size: 14, weight: .semibold).width(.condensed)
                )
                .foregroundStyle(isLuminanceReduced ? .white.opacity(0.65) : .white)
                .lineLimit(store.isConfirmedSaved ? 1 : 3)
                .minimumScaleFactor(0.45)
                .allowsTightening(true)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 10)

                Spacer(minLength: 0)

                BottomBarButton(
                    title: store.startLabel("done", fallback: "done_button"),
                    screenWidth: geo.size.width
                ) {
                    store.dismissFinished()
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
    }
}

// MARK: - Start day picker & connection states

private struct StartDayView: View {
    @ObservedObject var store: WatchStore
    @Environment(\.isLuminanceReduced) private var isLuminanceReduced
    @State private var confirmingDay: WatchDay? = nil

    var body: some View {
        Group {
            if let day = confirmingDay, case .list = store.startPhase {
                confirmDayView(day)
            } else {
                phaseBody
            }
        }
        .onChange(of: store.startPhase) { _, newPhase in
            if case .list = newPhase {
                return
            }
            confirmingDay = nil
        }
    }

    @ViewBuilder
    private var phaseBody: some View {
        switch store.startPhase {
        case .loading:
            ProgressView()
                .tint(isLuminanceReduced ? GPTheme.quiet.opacity(0.5) : GPTheme.lime)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .list(let days, _):
            let ordered = days.sorted { $0.sug && !$1.sug }
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(Array(ordered.enumerated()), id: \.element.id) { idx, day in
                        if day.sug {
                            suggestedDayBlock(day)
                                .padding(.bottom, 6)
                        } else {
                            if idx > 0 && !(ordered[idx - 1].sug) {
                                Rectangle()
                                    .fill(GPTheme.hairline)
                                    .frame(height: 1)
                                    .padding(.horizontal, 6)
                            }
                            plainDayRow(day)
                        }
                    }
                }
                .padding(.horizontal, 4)
                .padding(.vertical, 4)
            }
        case .closed:
            GeometryReader { geo in
                VStack(spacing: 10) {
                    Spacer(minLength: 0)
                    Image(systemName: "iphone")
                        .font(.system(size: 28, weight: .semibold))
                        .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.lime)
                        .accessibilityHidden(true)
                    Text(store.startLabel("open_phone", fallback: "open_phone"))
                        .font(.system(size: 16, weight: .bold).width(.condensed))
                        .foregroundStyle(isLuminanceReduced ? .white.opacity(0.65) : .white)
                        .lineLimit(3)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 10)
                    Spacer(minLength: 0)
                    BottomBarButton(
                        title: store.startLabel("retry", fallback: "retry_button"),
                        screenWidth: geo.size.width
                    ) {
                        store.retryStartDays()
                    }
                }
                .frame(width: geo.size.width, height: geo.size.height)
                }
        case .starting(let day):
            VStack(spacing: 10) {
                Text(day.name)
                    .font(.system(size: 24, weight: .black).width(.compressed))
                    .foregroundStyle(isLuminanceReduced ? .white.opacity(0.65) : .white)
                    .lineLimit(2)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .multilineTextAlignment(.center)
                ProgressView()
                    .tint(isLuminanceReduced ? GPTheme.quiet.opacity(0.5) : GPTheme.lime)
            }
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .refused(let why, _):
            GeometryReader { geo in
                VStack(spacing: 10) {
                    Spacer(minLength: 0)
                    Image(systemName: "exclamationmark.triangle")
                        .font(.system(size: 26, weight: .semibold))
                        .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.lime)
                        .accessibilityHidden(true)
                    Text(
                        why == "not_saved"
                            ? store.label("not_saved", fallback: "not_saved_try_again")
                            : store.startLabel("refused", fallback: "refused_busy")
                    )
                    .font(.system(size: 14, weight: .semibold).width(.condensed))
                    .foregroundStyle(isLuminanceReduced ? .white.opacity(0.65) : .white)
                    .lineLimit(3)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 10)
                    Spacer(minLength: 0)
                    BottomBarButton(
                        title: store.startLabel("retry", fallback: "retry_button"),
                        screenWidth: geo.size.width
                    ) {
                        store.retryStartDays()
                    }
                }
                .frame(width: geo.size.width, height: geo.size.height)
                }
        }
    }

    private func confirmDayView(_ day: WatchDay) -> some View {
        GeometryReader { geo in
            VStack(spacing: 6) {
                Spacer(minLength: 0)

                Text(day.name)
                    .font(.system(size: geo.size.width >= 188 ? 24 : 21, weight: .black).width(.compressed))
                    .foregroundStyle(isLuminanceReduced ? .white.opacity(0.7) : .white)
                    .lineLimit(3)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 8)

                Text(exerciseCountText(day.n))
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.quiet)
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)

                Spacer(minLength: 0)

                BottomBarButton(
                    title: store.startLabel("start", fallback: "start_button"),
                    screenWidth: geo.size.width
                ) {
                    confirmingDay = nil
                    store.startWorkoutDay(day)
                }

                Button {
                    confirmingDay = nil
                } label: {
                    Text(store.startLabel("back", fallback: "back_button"))
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GPTheme.quiet)
                        .lineLimit(1)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)
                        .frame(maxWidth: .infinity, minHeight: 28)
                        .contentShape(Rectangle())
                }
                .buttonStyle(TapStyle())
                .padding(.bottom, 2)
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
    }

    private func suggestedDayBlock(_ day: WatchDay) -> some View {
        Button {
            confirmingDay = day
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                Text(day.name)
                    .font(.system(size: 24, weight: .black).width(.compressed))
                    .foregroundStyle(isLuminanceReduced ? .white.opacity(0.75) : GPTheme.ink)
                    .lineLimit(2)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .multilineTextAlignment(.leading)

                Text(exerciseCountText(day.n))
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.ink.opacity(0.75))
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 62, alignment: .leading)
            .background {
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(isLuminanceReduced ? Color.clear : GPTheme.lime)
                    .overlay {
                        if isLuminanceReduced {
                            RoundedRectangle(cornerRadius: 14, style: .continuous)
                                .stroke(GPTheme.quiet.opacity(0.4), lineWidth: 1.5)
                        }
                    }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(TapStyle())
    }

    private func plainDayRow(_ day: WatchDay) -> some View {
        Button {
            confirmingDay = day
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(day.name)
                    .font(.system(size: 18, weight: .bold).width(.condensed))
                    .foregroundStyle(isLuminanceReduced ? .white.opacity(0.6) : .white)
                    .lineLimit(2)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Text("\(day.n)")
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(GPTheme.quiet.opacity(isLuminanceReduced ? 0.45 : 0.85))
                    .lineLimit(1)
            }
            .padding(.horizontal, 6)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(TapStyle())
    }

    private func exerciseCountText(_ n: Int) -> String {
        if let suffix = store.startStrings["exercises_suffix"], !suffix.isEmpty {
            return "\(n)\(suffix)"
        }
        return String(format: NSLocalizedString("exercises_count", comment: ""), n)
    }
}

// MARK: - Set entry screen (name, PlateBar, dual vertical drums, bottom Log bar)

private struct SetEntryView: View {
    @ObservedObject var store: WatchStore
    let item: WatchItem
    let set: WatchSet

    enum Field {
        case weight
        case reps
    }

    @State private var draft = WatchFlow.SetDraft(shownWeight: 0, opts: [], reps: 0, unit: "kg")
    @State private var weightIndex: Int = 0
    @State private var repsValue: Int = 0
    @State private var focused: Field = .weight
    @State private var logLocked: Bool = true
    @State private var hasAppeared: Bool = false

    private var shownWeight: Double {
        if !item.opts.isEmpty {
            return item.opts[min(max(0, weightIndex), item.opts.count - 1)]
        }
        return max(0, set.w - item.base)
    }

    private var weightDisplay: String {
        if let wl = set.wl, !wl.isEmpty {
            return wl
        }
        return "\(watchFormatNumber(shownWeight)) \(store.viewState.unit)"
    }

    private var weightA11y: String {
        store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": weightDisplay])
            .replacingOccurrences(of: "%@", with: weightDisplay)
    }

    var body: some View {
        GeometryReader { geo in
            let numeralSize = GPTheme.dualDrumSize(for: geo.size.width)

            VStack(spacing: 4) {
                ExerciseNameHeader(name: item.name, size: 15)
                    .padding(.horizontal, 6)

                PlateBar(
                    sets: item.sets,
                    currentSetID: set.u,
                    supersetPosition: watchGroupPosition(item: item, items: store.viewState.items)
                )
                .padding(.horizontal, 10)

                HStack(spacing: 0) {
                    if item.opts.isEmpty {
                        Text(set.wl ?? watchFormatNumber(shownWeight))
                            .font(.system(size: numeralSize * 0.85, weight: .black).width(.compressed).monospacedDigit())
                            .foregroundStyle(GPTheme.quiet)
                            .lineLimit(1)
                            .minimumScaleFactor(0.45)
                            .allowsTightening(true)
                            .frame(maxWidth: .infinity)
                            .accessibilityLabel(weightA11y)
                    } else {
                        Drum(
                            count: item.opts.count,
                            label: { idx in watchFormatNumber(item.opts[idx]) },
                            index: $weightIndex,
                            isFocused: focused == .weight,
                            unit: store.viewState.unit,
                            accessibilityLabel: store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": ""]).replacingOccurrences(of: "%@", with: "").trimmingCharacters(in: .whitespaces),
                            accessibilityValue: { idx in "\(watchFormatNumber(item.opts[idx])) \(store.viewState.unit)" },
                            numeralSize: numeralSize,
                            onFocus: { focused = .weight },
                            onUserChange: { newIdx in
                                draft.touchWeight(index: newIdx)
                            }
                        )
                    }

                    Text("×")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(GPTheme.quiet.opacity(0.65))
                        .padding(.horizontal, 2)
                        .accessibilityHidden(true)

                    Drum(
                        count: max(101, repsValue + 1),
                        label: { "\($0)" },
                        index: $repsValue,
                        isFocused: focused == .reps,
                        unit: store.label("reps", fallback: "reps_short"),
                        accessibilityLabel: store.label("reps", fallback: "reps_short"),
                        numeralSize: numeralSize,
                        onFocus: { focused = .reps },
                        onUserChange: { newReps in
                            draft.touchReps(newReps)
                        }
                    )
                }
                .padding(.horizontal, 4)
                .layoutPriority(1)

                BottomBarButton(
                    title: store.label("log", fallback: "log_button"),
                    disabled: logLocked,
                    screenWidth: geo.size.width
                ) {
                    guard !logLocked else { return }
                    logLocked = true
                    let storedWeight = item.opts.isEmpty ? set.w : (shownWeight + item.base)
                    store.logSet(item: item, set: set, weight: storedWeight, reps: repsValue)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .corner {
            HeartRateBadge(store: store)
        }
        .onAppear {
            let initialShown = set.w - item.base
            draft = WatchFlow.SetDraft(shownWeight: initialShown, opts: item.opts, reps: set.r, unit: store.viewState.unit)
            weightIndex = draft.weightIndex
            repsValue = draft.reps
            focused = item.opts.isEmpty ? .reps : .weight
            logLocked = true
        }
        .task(id: logLocked) {
            guard logLocked else { return }
            let delay: Duration = hasAppeared ? .seconds(2) : .milliseconds(700)
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            hasAppeared = true
            logLocked = false
        }
        .onChange(of: set.w) { _, _ in syncDraftFromServer() }
        .onChange(of: set.r) { _, _ in syncDraftFromServer() }
        .onChange(of: item.opts) { _, _ in syncDraftFromServer() }
        .onChange(of: store.viewState.unit) { _, _ in syncDraftFromServer() }
        .onChange(of: store.saveErrorCount) { _, _ in
            logLocked = false
        }
    }

    private func syncDraftFromServer() {
        let shown = set.w - item.base
        draft.syncFromServer(shownWeight: shown, opts: item.opts, reps: set.r, unit: store.viewState.unit)
        weightIndex = draft.weightIndex
        repsValue = draft.reps
    }
}

// MARK: - Timed hold screen (Idle, Running with edge ring, Stopped with drum)

private struct HoldEntryView: View {
    @ObservedObject var store: WatchStore
    let item: WatchItem
    let set: WatchSet

    enum Field {
        case weight
        case target
        case secs
    }

    @Environment(\.isLuminanceReduced) private var isLuminanceReduced
    @State private var displayOpts: [Double] = []
    @State private var weightIndex: Int = 0
    @State private var targetIndex: Int = 0
    @State private var targetValue: Int = WatchFlow.defaultHoldTarget
    @State private var secsIndex: Int = 0
    @State private var selectedWeight: Double?
    @State private var selectedWeightUnit: String?
    @State private var focused: Field = .target
    @State private var actionLocked: Bool = true
    @State private var resetLocked: Bool = true
    @State private var hasAppeared: Bool = false

    private var shownOpts: [Double] {
        item.opts.isEmpty ? [] : (displayOpts.isEmpty ? item.opts : displayOpts)
    }

    private var activeTimer: WatchHoldTimer? {
        guard let t = store.effectiveHoldTimer, t.wid == store.viewState.wid, t.set == set.u else { return nil }
        return t
    }

    private var isRunning: Bool { activeTimer?.startedAt != nil && activeTimer?.paused != true }

    private var isHoldPaused: Bool { activeTimer?.paused == true }

    private var stoppedSecs: Int? {
        guard !isRunning && !isHoldPaused else { return nil }
        return activeTimer?.secs
    }

    private enum HoldPhase: Equatable {
        case idle, running, paused, stopped
    }

    private var holdPhase: HoldPhase {
        if activeTimer?.startedAt != nil && !isHoldPaused { return .running }
        if isHoldPaused { return .paused }
        if stoppedSecs != nil { return .stopped }
        return .idle
    }

    private var shownWeight: Double {
        let opts = shownOpts
        if !opts.isEmpty {
            return opts[min(max(0, weightIndex), opts.count - 1)]
        }
        return max(0, set.w - item.base)
    }

    private var targetSecs: Int {
        WatchFlow.clampHoldTarget(activeTimer?.target ?? targetValue)
    }

    private var shownDrumTarget: Int {
        let opts = targetOpts
        guard !opts.isEmpty else { return WatchFlow.clampHoldTarget(targetValue) }
        return WatchFlow.clampHoldTarget(opts[min(max(0, targetIndex), opts.count - 1)])
    }

    private var targetOpts: [Int] {
        WatchFlow.holdTargetOptions(current: activeTimer?.target ?? item.target ?? targetValue)
    }

    var body: some View {
        Group {
            if let startedAt = activeTimer?.startedAt, !isHoldPaused {
                runningView(startedAt: startedAt)
            } else if isHoldPaused {
                pausedView
            } else if let secs = stoppedSecs {
                stoppedView(secs: secs)
            } else {
                idleView
            }
        }
        .corner {
            HeartRateBadge(store: store)
        }
        .onAppear {
            reconcileWeight(savedWeight: activeTimer?.weight, savedUnit: activeTimer?.unit)
            let initialTarget = WatchFlow.clampHoldTarget(activeTimer?.target ?? item.target ?? WatchFlow.defaultHoldTarget)
            targetValue = initialTarget
            let opts = WatchFlow.holdTargetOptions(current: initialTarget)
            targetIndex = opts.firstIndex(of: initialTarget) ?? 0
            if let s = stoppedSecs {
                secsIndex = WatchFlow.clampHoldSeconds(s) - 1
                focused = .secs
            } else {
                focused = .target
            }
            actionLocked = true
        }
        .task(id: actionLocked) {
            guard actionLocked else { return }
            let delay: Duration = hasAppeared ? .seconds(2) : .milliseconds(700)
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            hasAppeared = true
            actionLocked = false
        }
        .task(id: holdPhase) {
            // Reset sits where Pause was: it wakes up later than the rest, so a second tap can't throw the time away.
            resetLocked = true
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            if hasAppeared { actionLocked = false }
            try? await Task.sleep(for: .milliseconds(650))
            guard !Task.isCancelled else { return }
            resetLocked = false
        }
        .onChange(of: set.w) { _, _ in
            reconcileWeight(savedWeight: selectedWeight ?? activeTimer?.weight, savedUnit: selectedWeightUnit ?? activeTimer?.unit)
        }
        .onChange(of: item.opts) { _, _ in
            reconcileWeight(savedWeight: selectedWeight ?? activeTimer?.weight, savedUnit: selectedWeightUnit ?? activeTimer?.unit)
        }
        .onChange(of: store.viewState.unit) { _, _ in
            reconcileWeight(savedWeight: selectedWeight ?? activeTimer?.weight, savedUnit: selectedWeightUnit ?? activeTimer?.unit)
        }
        .onChange(of: item.target) { _, newTarget in
            guard activeTimer?.target == nil, let nt = newTarget else { return }
            let clamped = WatchFlow.clampHoldTarget(nt)
            targetValue = clamped
            targetIndex = WatchFlow.holdTargetOptions(current: clamped).firstIndex(of: clamped) ?? 0
        }
        .onChange(of: stoppedSecs) { _, newSecs in
            guard let s = newSecs else { return }
            secsIndex = WatchFlow.clampHoldSeconds(s) - 1
        }
        .onChange(of: store.saveErrorCount) { _, _ in
            actionLocked = false
            reconcileWeight(savedWeight: activeTimer?.weight, savedUnit: activeTimer?.unit)
            let curT = WatchFlow.clampHoldTarget(activeTimer?.target ?? item.target ?? WatchFlow.defaultHoldTarget)
            targetValue = curT
            targetIndex = WatchFlow.holdTargetOptions(current: curT).firstIndex(of: curT) ?? 0
            if let s = stoppedSecs {
                secsIndex = WatchFlow.clampHoldSeconds(s) - 1
            }
        }
    }

    private var idleView: some View {
        GeometryReader { geo in
            let hasOpts = !item.opts.isEmpty
            let numeralSize = hasOpts ? GPTheme.dualDrumSize(for: geo.size.width) : 48
            let opts = targetOpts

            VStack(spacing: 4) {
                ExerciseNameHeader(name: item.name, size: 15)
                    .padding(.horizontal, 6)

                PlateBar(
                    sets: item.sets,
                    currentSetID: set.u,
                    supersetPosition: watchGroupPosition(item: item, items: store.viewState.items)
                )
                .padding(.horizontal, 10)

                HStack(spacing: 4) {
                    if hasOpts {
                        Drum(
                            count: shownOpts.count,
                            label: { idx in watchFormatNumber(shownOpts[idx]) },
                            index: $weightIndex,
                            isFocused: focused == .weight,
                            unit: store.viewState.unit,
                            accessibilityLabel: store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": ""]).replacingOccurrences(of: "%@", with: "").trimmingCharacters(in: .whitespaces),
                            accessibilityValue: { idx in "\(watchFormatNumber(shownOpts[idx])) \(store.viewState.unit)" },
                            numeralSize: numeralSize,
                            onFocus: { focused = .weight },
                            onUserChange: { newIdx in applyWeightIndex(newIdx) }
                        )
                    }

                    Drum(
                        count: opts.count,
                        label: { idx in watchFormatDuration(opts[idx]) },
                        index: $targetIndex,
                        isFocused: focused == .target || !hasOpts,
                        unit: "",
                        accessibilityLabel: store.label("hold_timer_a11y", fallback: "hold_timer_a11y"),
                        accessibilityValue: { idx in watchSpokenDuration(opts[idx]) },
                        numeralSize: numeralSize,
                        onFocus: { focused = .target },
                        onUserChange: { newIdx in
                            let clampedIdx = min(max(0, newIdx), opts.count - 1)
                            let nextTarget = opts[clampedIdx]
                            targetValue = nextTarget
                            store.updateHoldTarget(item: item, set: set, target: nextTarget, weight: hasOpts ? shownWeight : nil)
                        }
                    )
                }
                .padding(.horizontal, 4)
                .layoutPriority(1)

                BottomBarButton(
                    title: store.label("hold_start", fallback: "hold_start"),
                    disabled: actionLocked || store.isSavingHold || isRunning,
                    screenWidth: geo.size.width
                ) {
                    startHoldTapped()
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
    }

    private func runningView(startedAt: Double) -> some View {
        TimelineView(.periodic(from: .now, by: isLuminanceReduced ? 60.0 : 0.25)) { context in
            let tgt = max(1, targetSecs)
            let paused = store.viewState.paused
            let nowMs = paused ? (store.viewState.pausedAt ?? context.date.timeIntervalSince1970 * 1000.0) : (context.date.timeIntervalSince1970 * 1000.0)
            let totalHeldMs = WatchFlow.holdTotalHeldMs(
                startedAt: startedAt,
                heldMs: activeTimer?.heldMs,
                paused: false,
                target: tgt,
                nowMs: nowMs
            )
            let remainingRaw = max(0, Double(tgt) - totalHeldMs / 1000.0)
            let remaining = max(0, Int(ceil(remainingRaw)))
            let progress = min(1.0, max(0.0, remainingRaw / Double(tgt)))

            GeometryReader { geo in
                let edgeR = GPTheme.bottomCornerRadius(for: geo.size.width)
                let ringShape = RoundedRectangle(cornerRadius: edgeR, style: .continuous)

                ZStack {
                    if !isLuminanceReduced {
                        ringShape
                            .trim(from: 0, to: CGFloat(progress))
                            .stroke(GPTheme.lime, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                            .padding(1.5)
                            .ignoresSafeArea()
                    }

                    VStack(spacing: 4) {
                        Spacer(minLength: 0)

                        Text(isLuminanceReduced ? "\(remaining / 60):--" : watchFormatDuration(remaining))
                            .font(.system(size: geo.size.width >= 188 ? 64 : 58, weight: .black).width(.compressed).monospacedDigit())
                            .foregroundStyle(isLuminanceReduced ? .white.opacity(0.6) : .white)
                            .lineLimit(1)
                            .minimumScaleFactor(0.45)
                            .allowsTightening(true)
                            .accessibilityLabel(store.label("hold_timer_a11y", fallback: "hold_timer_a11y"))
                            .accessibilityValue(watchSpokenDuration(remaining))

                        Spacer(minLength: 0)

                        BottomBarButton(
                            title: paused
                                ? store.label("resume", fallback: "resume_button")
                                : store.label("hold_pause", fallback: "hold_pause"),
                            disabled: actionLocked,
                            screenWidth: geo.size.width
                        ) {
                            // The whole workout is paused: this button brings it back, hold included.
                            if paused {
                                store.resumeWorkout()
                                return
                            }
                            guard !actionLocked else { return }
                            actionLocked = true
                            store.pauseHold(item: item, set: set)
                        }
                    }
                    .frame(width: geo.size.width, height: geo.size.height)
                }
            }
        }
    }

    private var pausedView: some View {
        let tgt = max(1, targetSecs)
        let heldMs = activeTimer?.heldMs ?? 0
        let heldSecs = WatchFlow.holdHeldSecs(startedAt: nil, heldMs: heldMs, paused: true, target: tgt, nowMs: 0)
        let remainSecs = WatchFlow.holdRemainingSecs(startedAt: nil, heldMs: heldMs, paused: true, target: tgt, nowMs: 0)
        let heldFormatted = watchFormatDuration(heldSecs)

        return GeometryReader { geo in
            VStack(spacing: 4) {
                Spacer(minLength: 0)

                Text(store.label("paused", fallback: "paused_badge"))
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.lime)
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)

                Text(watchFormatDuration(remainSecs))
                    .font(.system(size: geo.size.width >= 188 ? 50 : 44, weight: .black).width(.compressed).monospacedDigit())
                    .foregroundStyle(isLuminanceReduced ? .white.opacity(0.6) : .white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .accessibilityLabel(store.label("hold_timer_a11y", fallback: "hold_timer_a11y"))
                    .accessibilityValue(watchSpokenDuration(remainSecs))

                Spacer(minLength: 0)

                BottomBarButton(
                    title: store.label("hold_continue", fallback: "hold_continue"),
                    disabled: actionLocked || store.isSavingHold,
                    screenWidth: geo.size.width
                ) {
                    guard !actionLocked, !store.isSavingHold else { return }
                    actionLocked = true
                    store.resumeHold(item: item, set: set)
                }

                HStack(spacing: 4) {
                    if heldSecs >= 1 {
                        PressToLogButton(
                            title: store.formatLabel("hold_log", fallback: "hold_log", args: ["t": heldFormatted]).replacingOccurrences(of: "%@", with: heldFormatted),
                            hint: store.label("hold_log_hint", fallback: "hold_log_hint"),
                            disabled: actionLocked
                        ) {
                            guard !actionLocked else { return }
                            actionLocked = true
                            let storedWeight = item.opts.isEmpty ? set.w : (shownWeight + item.base)
                            store.logHoldSet(item: item, set: set, fallbackWeight: storedWeight, fallbackSecs: heldSecs, target: tgt)
                        }
                    }

                    Button {
                        guard !actionLocked, !resetLocked else { return }
                        actionLocked = true
                        store.resetHold(item: item, set: set)
                    } label: {
                        Text(store.label("hold_reset", fallback: "hold_reset"))
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                            .minimumScaleFactor(0.45)
                            .allowsTightening(true)
                            .frame(maxWidth: .infinity, minHeight: 38)
                            .background(GPTheme.glass, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .buttonStyle(TapStyle())
                    .disabled(actionLocked || resetLocked)
                }
                .padding(.horizontal, 6)
                .padding(.bottom, 2)
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
    }

    private func stoppedView(secs: Int) -> some View {
        GeometryReader { geo in
            let hasOpts = !item.opts.isEmpty
            let numeralSize = hasOpts ? GPTheme.dualDrumSize(for: geo.size.width) : 48

            VStack(spacing: 4) {
                ExerciseNameHeader(name: item.name, size: 15)
                    .padding(.horizontal, 6)

                PlateBar(
                    sets: item.sets,
                    currentSetID: set.u,
                    supersetPosition: watchGroupPosition(item: item, items: store.viewState.items)
                )
                .padding(.horizontal, 10)

                HStack(spacing: 4) {
                    if hasOpts {
                        Drum(
                            count: shownOpts.count,
                            label: { idx in watchFormatNumber(shownOpts[idx]) },
                            index: $weightIndex,
                            isFocused: focused == .weight,
                            unit: store.viewState.unit,
                            accessibilityLabel: store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": ""]).replacingOccurrences(of: "%@", with: "").trimmingCharacters(in: .whitespaces),
                            accessibilityValue: { idx in "\(watchFormatNumber(shownOpts[idx])) \(store.viewState.unit)" },
                            numeralSize: numeralSize,
                            onFocus: { focused = .weight },
                            onUserChange: { newIdx in applyWeightIndex(newIdx) }
                        )
                    }

                    Drum(
                        count: WatchFlow.maxHoldSeconds,
                        label: { idx in watchFormatDuration(idx + 1) },
                        index: $secsIndex,
                        isFocused: focused == .secs || !hasOpts,
                        unit: "",
                        accessibilityLabel: store.label("hold_timer_a11y", fallback: "hold_timer_a11y"),
                        accessibilityValue: { idx in watchSpokenDuration(idx + 1) },
                        numeralSize: numeralSize,
                        onFocus: { focused = .secs },
                        onUserChange: { newIdx in
                            let newSecs = WatchFlow.clampHoldSeconds(newIdx + 1)
                            store.adjustHold(item: item, set: set, secs: newSecs, weight: item.opts.isEmpty ? nil : shownWeight)
                        }
                    )
                }
                .padding(.horizontal, 4)
                .layoutPriority(1)

                BottomBarButton(
                    title: store.label("log", fallback: "log_button"),
                    disabled: actionLocked || secs < 1,
                    screenWidth: geo.size.width,
                    leadingIcon: "arrow.counterclockwise",
                    leadingLabel: store.label("hold_again", fallback: "hold_again"),
                    leadingDisabled: actionLocked,
                    leadingAction: {
                        guard !actionLocked else { return }
                        actionLocked = true
                        store.resetHold(item: item, set: set)
                    }
                ) {
                    guard !actionLocked, secs >= 1 else { return }
                    actionLocked = true
                    let storedWeight = item.opts.isEmpty ? set.w : (shownWeight + item.base)
                    store.logHoldSet(item: item, set: set, fallbackWeight: storedWeight, fallbackSecs: WatchFlow.clampHoldSeconds(secsIndex + 1), target: shownDrumTarget)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
    }

    private func startHoldTapped() {
        guard !actionLocked, !store.isSavingHold, !isRunning else { return }
        actionLocked = true
        store.startHold(item: item, set: set, target: shownDrumTarget, weight: item.opts.isEmpty ? nil : shownWeight)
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
        selectedWeight = savedWeight == nil ? nil : sel.weight
        selectedWeightUnit = savedWeight == nil ? nil : sel.unit
    }

    private func applyWeightIndex(_ nextIdx: Int) {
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
        selectedWeight = sel.weight
        selectedWeightUnit = sel.unit
        store.updateHoldWeight(item: item, set: set, weight: w)
    }
}

private struct PressToLogButton: View {
    let title: String
    let hint: String
    let disabled: Bool
    let action: () -> Void

    @State private var isPressing = false
    @State private var completed = false
    @State private var showingHint = false
    @State private var hintToken = 0

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        Text(showingHint ? hint : title)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(.white)
            .lineLimit(1)
            .minimumScaleFactor(0.45)
            .allowsTightening(true)
            .frame(maxWidth: .infinity, minHeight: 38)
            .background {
                ZStack(alignment: .leading) {
                    shape.fill(GPTheme.glass)
                    GeometryReader { g in
                        GPTheme.lime.opacity(0.45)
                            .frame(width: isPressing ? g.size.width : 0)
                            .animation(isPressing ? .linear(duration: 3.0) : nil, value: isPressing)
                    }
                    .allowsHitTesting(false)
                }
                .clipShape(shape)
            }
            .contentShape(shape)
            .opacity(disabled ? 0.5 : 1)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(title)
            .accessibilityAddTraits(.isButton)
            .accessibilityAction {
                guard !disabled else { return }
                action()
            }
            .onLongPressGesture(minimumDuration: 3.0, maximumDistance: 24, perform: {
                guard !disabled,
                      DragOwner.current != .pager,
                      !SwipeGuard.justSwiped else {
                    isPressing = false
                    return
                }
                completed = true
                isPressing = false
                showingHint = false
                WKInterfaceDevice.current().play(.success)
                action()
            }, onPressingChanged: { pressing in
                if pressing {
                    guard !disabled else { return }
                    completed = false
                    showingHint = false
                    isPressing = true
                } else {
                    let wasPressing = isPressing
                    isPressing = false
                    if wasPressing && !completed && !disabled &&
                        DragOwner.current != .pager &&
                        !SwipeGuard.justSwiped {
                        showingHint = true
                        hintToken += 1
                    }
                    completed = false
                }
            })
            .task(id: hintToken) {
                guard showingHint else { return }
                try? await Task.sleep(for: .milliseconds(1500))
                guard !Task.isCancelled else { return }
                showingHint = false
            }
            .onChange(of: disabled) { _, isDisabled in
                if isDisabled {
                    isPressing = false
                }
            }
            .onDisappear {
                isPressing = false
                showingHint = false
            }
    }
}

// MARK: - First weight setup

private struct FirstWeightView: View {
    @ObservedObject var store: WatchStore
    let item: WatchItem
    let first: WatchFirstSetup

    @State private var draft = WatchFlow.FirstWeightDraft(def: 0, opts: [], unit: "kg")
    @State private var selectedIndex: Int = 0
    @State private var locked: Bool = true
    @State private var hasAppeared: Bool = false

    private var options: [Double] {
        draft.options.isEmpty ? [first.def] : draft.options
    }

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 2) {
                ExerciseNameHeader(name: item.name, size: 15)
                    .padding(.horizontal, 6)

                Text(store.label("first_title", fallback: "first_title"))
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GPTheme.quiet)
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .fixedSize(horizontal: false, vertical: true)

                Drum(
                    count: options.count,
                    label: { idx in watchFormatNumber(options[idx]) },
                    index: $selectedIndex,
                    isFocused: true,
                    unit: store.viewState.unit,
                    accessibilityLabel: store.label("first_title", fallback: "first_title"),
                    accessibilityValue: { idx in "\(watchFormatNumber(options[idx])) \(store.viewState.unit)" },
                    numeralSize: 50,
                    onUserChange: { newIdx in
                        draft.select(index: newIdx)
                    }
                )
                .layoutPriority(1)

                BottomBarButton(
                    title: store.label("save", fallback: "save_button"),
                    disabled: locked,
                    screenWidth: geo.size.width
                ) {
                    guard !locked else { return }
                    locked = true
                    let shownUnit = draft.unit
                    let shownWeight = draft.weight
                    let shownSets = WatchFlow.firstSets(from: first, weight: shownWeight)
                    store.saveFirstWeight(item: item, weight: shownWeight, unit: shownUnit, sets: shownSets)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .corner {
            HeartRateBadge(store: store)
        }
        .onAppear {
            draft = WatchFlow.FirstWeightDraft(def: first.def, opts: first.opts, unit: store.viewState.unit)
            selectedIndex = draft.index
            locked = true
        }
        .task(id: locked) {
            guard locked else { return }
            let delay: Duration = hasAppeared ? .seconds(2) : .milliseconds(700)
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            hasAppeared = true
            locked = false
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
        draft.sync(
            def: first.def,
            opts: first.opts,
            unit: store.viewState.unit,
            availableSetKeys: Array(first.sets.keys)
        )
        selectedIndex = draft.index
    }
}

// MARK: - Empty machine weight

private struct MachineBaseView: View {
    @ObservedObject var store: WatchStore
    let machine: WatchMachineAsk

    @State private var draft = WatchFlow.MachineBaseDraft(initial: 0, unit: "kg")
    @State private var value: Int = 0
    @State private var locked: Bool = true
    @State private var hasAppeared: Bool = false

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 2) {
                ExerciseNameHeader(name: machine.name, size: 15)
                    .padding(.horizontal, 6)

                Text(store.label("base_title", fallback: "base_title"))
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(GPTheme.quiet)
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .fixedSize(horizontal: false, vertical: true)

                Drum(
                    count: WatchFlow.maxMachineBaseWeight + 1,
                    label: { "\($0)" },
                    index: $value,
                    isFocused: true,
                    unit: store.viewState.unit,
                    accessibilityLabel: store.label("base_title", fallback: "base_title"),
                    accessibilityValue: { idx in "\(idx) \(store.viewState.unit)" },
                    numeralSize: 50,
                    onUserChange: { newVal in
                        draft.set(newVal)
                    }
                )
                .layoutPriority(1)

                BottomBarButton(
                    title: store.label("save", fallback: "save_button"),
                    disabled: locked,
                    screenWidth: geo.size.width,
                    leadingIcon: "xmark",
                    leadingLabel: store.label("skip_btn", fallback: "skip_button"),
                    leadingDisabled: locked,
                    leadingAction: {
                        guard !locked else { return }
                        locked = true
                        store.saveBaseWeight(machine: machine, weight: 0)
                    }
                ) {
                    guard !locked else { return }
                    locked = true
                    store.saveBaseWeight(machine: machine, weight: Double(draft.value))
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
        .corner {
            HeartRateBadge(store: store)
        }
        .onAppear {
            draft = WatchFlow.MachineBaseDraft(initial: 0, unit: store.viewState.unit)
            value = draft.value
            locked = true
        }
        .task(id: locked) {
            guard locked else { return }
            let delay: Duration = hasAppeared ? .seconds(2) : .milliseconds(700)
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            hasAppeared = true
            locked = false
        }
        .onChange(of: store.viewState.unit) { _, newUnit in
            draft.sync(unit: newUnit)
            value = draft.value
        }
        .onChange(of: store.saveErrorCount) { _, _ in
            locked = false
        }
    }
}
