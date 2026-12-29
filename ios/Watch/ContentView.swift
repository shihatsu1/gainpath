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
        ZStack(alignment: .bottom) {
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

            if let saveError = store.saveError {
                Text(saveError)
                    .font(.caption2)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(Color.red.opacity(0.85), in: RoundedRectangle(cornerRadius: 6))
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
            VStack(spacing: 10) {
                StatusMessageView(
                    icon: "checkmark.circle.fill",
                    title: store.isConfirmedSaved
                        ? store.label("saved", fallback: "saved_confirmed")
                        : store.label("saved_on_watch", fallback: "saved_on_watch"),
                    subtitle: nil
                )
                watchPrimaryButton(
                    title: store.startLabel("done", fallback: "done_button"),
                    height: 40,
                    disabled: false
                ) {
                    store.dismissFinished()
                }
                .padding(.horizontal, 8)
            }
            .id(viewID)
        }
    }
}

private struct StartDayView: View {
    @ObservedObject var store: WatchStore

    var body: some View {
        switch store.startPhase {
        case .loading:
            VStack(spacing: 8) {
                ProgressView()
                    .tint(gpLime)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .list(let days, _):
            ScrollView {
                VStack(spacing: 6) {
                    ForEach(days) { day in
                        Button {
                            store.startWorkoutDay(day)
                        } label: {
                            HStack(spacing: 6) {
                                VStack(alignment: .leading, spacing: 2) {
                                    HStack(spacing: 5) {
                                        Text(day.name)
                                            .font(.headline)
                                            .lineLimit(1)
                                            .minimumScaleFactor(0.8)
                                            .foregroundStyle(.white)
                                        if day.sug {
                                            Text(store.startLabel("suggested", fallback: "suggested_badge"))
                                                .font(.caption2.weight(.semibold))
                                                .foregroundStyle(gpInk)
                                                .padding(.horizontal, 5)
                                                .padding(.vertical, 1)
                                                .background(gpLime, in: Capsule())
                                        }
                                    }
                                    Text(exerciseCountText(day.n))
                                        .font(.caption2)
                                        .foregroundStyle(gpMuted)
                                        .lineLimit(1)
                                }
                                Spacer(minLength: 0)
                                Image(systemName: "play.fill")
                                    .font(.caption2.weight(.bold))
                                    .foregroundStyle(day.sug ? gpLime : gpMuted)
                                    .accessibilityHidden(true)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 8)
                            .frame(maxWidth: .infinity, minHeight: 50, alignment: .leading)
                            .background(gpSurface, in: RoundedRectangle(cornerRadius: 10))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 4)
                .padding(.vertical, 4)
            }
        case .closed:
            VStack(spacing: 10) {
                Image(systemName: "iphone")
                    .font(.title3)
                    .foregroundStyle(gpLime)
                    .accessibilityHidden(true)
                Text(store.startLabel("open_phone", fallback: "open_phone"))
                    .font(.headline)
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.8)
                watchPrimaryButton(
                    title: store.startLabel("retry", fallback: "retry_button"),
                    height: 40,
                    disabled: false
                ) {
                    store.retryStartDays()
                }
            }
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .starting(let day):
            VStack(spacing: 8) {
                ProgressView()
                    .tint(gpLime)
                Text(store.startLabel("starting", fallback: "starting_workout"))
                    .font(.headline)
                Text(day.name)
                    .font(.footnote)
                    .foregroundStyle(gpMuted)
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .refused(let why, _):
            VStack(spacing: 10) {
                Image(systemName: "exclamationmark.triangle")
                    .font(.title3)
                    .foregroundStyle(gpLime)
                    .accessibilityHidden(true)
                Text(
                    why == "not_saved"
                        ? store.label("not_saved", fallback: "not_saved_try_again")
                        : store.startLabel("refused", fallback: "refused_busy")
                )
                .font(.footnote.weight(.semibold))
                .multilineTextAlignment(.center)
                .minimumScaleFactor(0.8)
                watchPrimaryButton(
                    title: store.startLabel("retry", fallback: "retry_button"),
                    height: 40,
                    disabled: false
                ) {
                    store.retryStartDays()
                }
            }
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func exerciseCountText(_ n: Int) -> String {
        if let suffix = store.startStrings["exercises_suffix"], !suffix.isEmpty {
            return "\(n)\(suffix)"
        }
        return String(format: NSLocalizedString("exercises_count", comment: ""), n)
    }
}

private struct WatchPendingIcon: View {
    @ObservedObject var store: WatchStore

    var body: some View {
        if store.pendingCount > 0 {
            Image(systemName: "icloud.slash")
                .font(.caption2)
                .foregroundStyle(gpLime)
                .accessibilityLabel(
                    store.formatLabel(
                        "pending_a11y",
                        fallback: "pending_sync_a11y",
                        args: ["n": String(store.pendingCount)]
                    ).replacingOccurrences(of: "%d", with: String(store.pendingCount))
                )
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

/// Plain-styled primary lime button without the extra padding `.borderedProminent` adds.
@MainActor
private func watchPrimaryButton(
    title: String,
    height: CGFloat,
    disabled: Bool,
    accessibilityLabel: String? = nil,
    action: @escaping () -> Void
) -> some View {
    Button(action: action) {
        Text(title)
            .font(.headline)
            .lineLimit(1)
            .minimumScaleFactor(0.75)
            .foregroundStyle(gpInk)
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .background(
                gpLime.opacity(disabled ? 0.5 : 1.0),
                in: RoundedRectangle(cornerRadius: min(12, height / 2))
            )
            .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled(disabled)
    .accessibilityLabel(accessibilityLabel ?? title)
}

@MainActor
private func watchSecondaryButton(
    title: String,
    height: CGFloat,
    disabled: Bool = false,
    accessibilityLabel: String? = nil,
    font: Font = .footnote.weight(.semibold),
    action: @escaping () -> Void
) -> some View {
    Button(action: action) {
        Text(title)
            .font(font)
            .lineLimit(1)
            .minimumScaleFactor(0.7)
            .foregroundStyle(.white.opacity(disabled ? 0.5 : 1.0))
            .frame(maxWidth: .infinity)
            .frame(height: height)
            .background(gpSurface, in: RoundedRectangle(cornerRadius: 8))
            .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled(disabled)
    .accessibilityLabel(accessibilityLabel ?? title)
}

@MainActor
private func watchStepperButton(
    systemName: String,
    label: String,
    height: CGFloat,
    action: @escaping () -> Void
) -> some View {
    Button(action: action) {
        Image(systemName: systemName)
            .font(.caption.weight(.bold))
            .frame(width: 44, height: height)
            .background(gpSurface, in: RoundedRectangle(cornerRadius: 8))
            .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .frame(minWidth: 44, minHeight: height)
    .accessibilityLabel(label)
}

private func watchGroupPositionText(item: WatchItem, items: [WatchItem]) -> String? {
    guard let g = item.g, let ge = item.ge, ge > g,
          let idx = items.firstIndex(where: { $0.u == item.u }),
          idx >= g, idx <= ge else {
        return nil
    }
    return "\(idx - g + 1)/\(ge - g + 1)"
}

private func watchSpokenDuration(_ seconds: Int) -> String {
    let clamped = max(0, seconds)
    let formatter = DateComponentsFormatter()
    formatter.allowedUnits = clamped >= 60 ? [.minute, .second] : [.second]
    formatter.unitsStyle = .full
    formatter.zeroFormattingBehavior = .dropLeading
    return formatter.string(from: TimeInterval(clamped)) ?? watchFormatDuration(clamped)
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

private func watchClamp(_ value: CGFloat, _ lower: CGFloat, _ upper: CGFloat) -> CGFloat {
    min(max(value, lower), upper)
}

@MainActor
private func watchRatingGrid(
    store: WatchStore,
    options: [FeelOption],
    rowHeight: CGFloat,
    spacing: CGFloat,
    disabled: Bool,
    onSelect: @escaping (String) -> Void
) -> some View {
    VStack(spacing: spacing) {
        HStack(spacing: spacing) {
            ForEach(Array(options.prefix(2))) { option in
                watchSecondaryButton(
                    title: store.label(option.labelKey, fallback: option.fallback),
                    height: rowHeight,
                    disabled: disabled
                ) {
                    onSelect(option.id)
                }
            }
        }
        if options.count > 2 {
            HStack(spacing: spacing) {
                ForEach(Array(options.dropFirst(2).prefix(2))) { option in
                    watchSecondaryButton(
                        title: store.label(option.labelKey, fallback: option.fallback),
                        height: rowHeight,
                        disabled: disabled
                    ) {
                        onSelect(option.id)
                    }
                }
            }
        }
    }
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
    @State private var hasAppeared: Bool = false

    private var isA11y: Bool {
        dynamicTypeSize.isAccessibilitySize
    }

    private var useTileLayout: Bool {
        dynamicTypeSize >= .xxLarge && !isA11y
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
        var parts: [String] = [
            raw.contains("%d")
                ? String(format: NSLocalizedString("set_progress", comment: ""), idx, total)
                : raw
        ]
        if let grp = watchGroupPositionText(item: item, items: store.viewState.items) {
            parts.append(grp)
        }
        if let hr = store.workout.heartRateBPM {
            let hrText = store.formatLabel("bpm", fallback: "hr_format", args: ["n": String(Int(hr.rounded()))])
            parts.append(
                hrText.contains("%d")
                    ? String(format: NSLocalizedString("hr_format", comment: ""), Int(hr.rounded()))
                    : hrText
            )
        }
        return parts.joined(separator: " · ")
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
        Group {
            if isA11y {
                ScrollView {
                    VStack(spacing: 6) {
                        headerContent(multiline: true)
                        stepperControls(rowHeight: 44)
                    }
                    .padding(.horizontal, 4)
                    .padding(.bottom, 6)
                }
                .safeAreaInset(edge: .bottom) {
                    logButton(height: 44)
                        .padding(.horizontal, 4)
                        .padding(.top, 4)
                        .background(gpBackground.opacity(0.95))
                }
            } else if useTileLayout {
                GeometryReader { geo in
                    let h = geo.size.height
                    let spacing: CGFloat = 4
                    let headerReserve: CGFloat = 40
                    let btnH = watchClamp((h - headerReserve - spacing * 2) * 0.42, 40, 46)
                    let tileH = watchClamp(h - headerReserve - btnH - spacing * 2, 44, 72)

                    VStack(spacing: spacing) {
                        headerContent(multiline: false)
                        Spacer(minLength: 0)
                        tileControls(tileHeight: tileH)
                        Spacer(minLength: 0)
                        logButton(height: btnH)
                    }
                    .padding(.horizontal, 4)
                    .frame(width: geo.size.width, height: geo.size.height)
                }
            } else {
                GeometryReader { geo in
                    let h = geo.size.height
                    let spacing: CGFloat = 3
                    let headerReserve: CGFloat = 34
                    let avail = max(0, h - headerReserve - spacing * 4)
                    let unit = avail / 3.15
                    let rowH = watchClamp(unit, 34, 44)
                    let btnH = watchClamp(unit * 1.15, 40, 46)

                    VStack(spacing: spacing) {
                        headerContent(multiline: false)
                        Spacer(minLength: 0)
                        stepperControls(rowHeight: rowH)
                        Spacer(minLength: 0)
                        logButton(height: btnH)
                    }
                    .padding(.horizontal, 4)
                    .frame(width: geo.size.width, height: geo.size.height)
                }
            }
        }
        .onAppear {
            initializeValues()
            logLocked = true
        }
        .task(id: logLocked) {
            guard logLocked else { return }
            let delay: UInt64 = hasAppeared ? 2_000_000_000 : 700_000_000
            try? await Task.sleep(nanoseconds: delay)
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

    @ViewBuilder
    private func headerContent(multiline: Bool) -> some View {
        VStack(spacing: 1) {
            Text(item.name)
                .font(.caption.weight(.semibold))
                .lineLimit(multiline ? 2 : 1)
                .minimumScaleFactor(0.75)
                .truncationMode(.middle)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .accessibilityLabel(item.name)

            HStack(spacing: 3) {
                Text(setNumberText)
                    .font(.caption2)
                    .foregroundStyle(gpMuted)
                    .lineLimit(multiline ? nil : 1)
                    .minimumScaleFactor(multiline ? 1.0 : 0.72)
                    .multilineTextAlignment(.center)
                WatchPendingIcon(store: store)
            }
        }
    }

    @ViewBuilder
    private func stepperControls(rowHeight: CGFloat) -> some View {
        if item.opts.isEmpty {
            Text(weightDisplay)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(gpMuted)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
                .frame(maxWidth: .infinity)
                .frame(height: rowHeight)
                .accessibilityLabel(weightA11y)
        } else {
            valueStepperRow(
                value: weightDisplay,
                isFocused: focused == .weight,
                rowHeight: rowHeight,
                minusLabel: store.label("dec_w", fallback: "decrease_weight"),
                plusLabel: store.label("inc_w", fallback: "increase_weight"),
                valueA11y: weightA11y,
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
            rowHeight: rowHeight,
            minusLabel: store.label("dec_r", fallback: "decrease_reps"),
            plusLabel: store.label("inc_r", fallback: "increase_reps"),
            valueA11y: nil,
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

    @ViewBuilder
    private func tileControls(tileHeight: CGFloat) -> some View {
        HStack(spacing: 4) {
            if item.opts.isEmpty {
                Text(weightDisplay)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(gpMuted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .frame(maxWidth: .infinity)
                    .frame(height: tileHeight)
                    .background(gpSurface, in: RoundedRectangle(cornerRadius: 10))
                    .accessibilityLabel(weightA11y)
            } else {
                Button { focused = .weight } label: {
                    Text(weightDisplay)
                        .font(.footnote.weight(.semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.65)
                        .frame(maxWidth: .infinity)
                        .frame(height: tileHeight)
                }
                .buttonStyle(.plain)
                .background {
                    RoundedRectangle(cornerRadius: 10)
                        .fill(gpSurface)
                        .overlay {
                            RoundedRectangle(cornerRadius: 10)
                                .stroke(focused == .weight ? gpLime : Color.clear, lineWidth: 1.5)
                        }
                }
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
                .accessibilityLabel(weightA11y)
                .accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: stepWeight(1)
                    case .decrement: stepWeight(-1)
                    @unknown default: break
                    }
                }
            }

            Button { focused = .reps } label: {
                Text("\(draft.reps) \(store.label("reps", fallback: "reps_short"))")
                    .font(.footnote.weight(.semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)
                    .frame(maxWidth: .infinity)
                    .frame(height: tileHeight)
            }
            .buttonStyle(.plain)
            .background {
                RoundedRectangle(cornerRadius: 10)
                    .fill(gpSurface)
                    .overlay {
                        RoundedRectangle(cornerRadius: 10)
                            .stroke(focused == .reps ? gpLime : Color.clear, lineWidth: 1.5)
                    }
            }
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
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: stepReps(1)
                case .decrement: stepReps(-1)
                @unknown default: break
                }
            }
        }
    }

    private func logButton(height: CGFloat) -> some View {
        watchPrimaryButton(
            title: store.label("log", fallback: "log_button"),
            height: height,
            disabled: logLocked
        ) {
            guard !logLocked else { return }
            logLocked = true
            let storedWeight = item.opts.isEmpty ? set.w : (shownWeight + item.base)
            store.logSet(item: item, set: set, weight: storedWeight, reps: draft.reps)
        }
    }

    private func valueStepperRow(
        value: String,
        isFocused: Bool,
        rowHeight: CGFloat,
        minusLabel: String,
        plusLabel: String,
        valueA11y: String?,
        onFocus: @escaping () -> Void,
        onMinus: @escaping () -> Void,
        onPlus: @escaping () -> Void
    ) -> some View {
        HStack(spacing: 4) {
            watchStepperButton(systemName: "minus", label: minusLabel, height: rowHeight, action: onMinus)

            Button(action: onFocus) {
                Text(value)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.68)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .frame(height: rowHeight)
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
            .accessibilityLabel(valueA11y ?? value)

            watchStepperButton(systemName: "plus", label: plusLabel, height: rowHeight, action: onPlus)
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
    @State private var hasAppeared: Bool = false

    private var isA11y: Bool {
        dynamicTypeSize.isAccessibilitySize
    }

    private var useTileLayout: Bool {
        dynamicTypeSize >= .xxLarge && !isA11y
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

    private var weightA11y: String {
        store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": weightDisplay])
            .replacingOccurrences(of: "%@", with: weightDisplay)
    }

    private var setNumberText: String {
        let idx = (item.sets.firstIndex(where: { $0.u == set.u }) ?? 0) + 1
        let total = item.sets.count
        let raw = store.formatLabel(
            "set_of",
            fallback: "set_progress",
            args: ["i": String(idx), "n": String(total)]
        )
        var parts: [String] = [
            raw.contains("%d")
                ? String(format: NSLocalizedString("set_progress", comment: ""), idx, total)
                : raw
        ]
        if let grp = watchGroupPositionText(item: item, items: store.viewState.items) {
            parts.append(grp)
        }
        if let best = item.best, best > 0 {
            let bestFmt = watchFormatDuration(best)
            let bRaw = store.formatLabel("hold_best", fallback: "hold_best", args: ["t": bestFmt])
                .replacingOccurrences(of: "%@", with: bestFmt)
            parts.append(bRaw)
        }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        Group {
            if let startedAt = activeTimer?.startedAt {
                TimelineView(.periodic(from: .now, by: 0.25)) { context in
                    let elapsed = max(0, Int(floor(context.date.timeIntervalSince1970 - startedAt / 1000.0)))
                    let timerText = Text(watchFormatDuration(elapsed))
                        .font(.system(.title, design: .monospaced).weight(.bold))
                        .foregroundStyle(gpLime)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .accessibilityLabel(store.label("hold_timer_a11y", fallback: "hold_timer_a11y"))
                        .accessibilityValue(watchSpokenDuration(elapsed))
                        .onChange(of: elapsed) { _, secs in
                            if let best = item.best, best > 0, secs > best, activeTimer?.bestAlerted != true {
                                store.markHoldBestAlerted(item: item, set: set)
                            }
                        }

                    let makeStopButton: (CGFloat) -> AnyView = { btnH in
                        AnyView(watchPrimaryButton(
                            title: store.label("hold_stop", fallback: "hold_stop"),
                            height: btnH,
                            disabled: actionLocked
                        ) {
                            guard !actionLocked else { return }
                            actionLocked = true
                            let nowSecs = WatchFlow.clampHoldSeconds(Int(round(Date().timeIntervalSince1970 - startedAt / 1000.0)))
                            store.stopHold(item: item, set: set, secs: nowSecs, weight: item.opts.isEmpty ? nil : shownWeight) {
                                syncing = true
                                crownSecs = Double(nowSecs)
                                lastSentCrownSecs = nowSecs
                                focused = .secs
                                Task { @MainActor in syncing = false }
                            }
                        })
                    }

                    if isA11y {
                        ScrollView {
                            VStack(spacing: 6) {
                                holdHeader(multiline: true)
                                timerText
                            }
                            .padding(.horizontal, 4)
                            .padding(.bottom, 6)
                        }
                        .safeAreaInset(edge: .bottom) {
                            makeStopButton(44)
                                .padding(.horizontal, 4)
                                .padding(.top, 4)
                                .background(gpBackground.opacity(0.95))
                        }
                    } else {
                        GeometryReader { geo in
                            let btnH = watchClamp(geo.size.height * 0.28, 40, 46)
                            VStack(spacing: 4) {
                                holdHeader(multiline: false)
                                Spacer(minLength: 0)
                                timerText
                                Spacer(minLength: 0)
                                makeStopButton(btnH)
                            }
                            .padding(.horizontal, 4)
                            .frame(width: geo.size.width, height: geo.size.height)
                        }
                    }
                }
            } else if let secs = stoppedSecs {
                let makeLogBtn: (CGFloat) -> AnyView = { h in
                    AnyView(watchPrimaryButton(
                        title: store.label("log", fallback: "log_button"),
                        height: h,
                        disabled: actionLocked || secs < 1
                    ) {
                        guard !actionLocked, secs >= 1 else { return }
                        actionLocked = true
                        let storedWeight = item.opts.isEmpty ? set.w : (shownWeight + item.base)
                        store.logHoldSet(item: item, set: set, fallbackWeight: storedWeight, fallbackSecs: secs)
                    })
                }
                let makeAgainBtn: (CGFloat) -> AnyView = { h in
                    AnyView(watchSecondaryButton(
                        title: store.label("hold_again", fallback: "hold_again"),
                        height: h,
                        disabled: actionLocked
                    ) {
                        guard !actionLocked else { return }
                        actionLocked = true
                        store.resetHold(item: item, set: set)
                    })
                }

                if isA11y {
                    ScrollView {
                        VStack(spacing: 6) {
                            holdHeader(multiline: true)
                            holdWeightRow(rowHeight: 44)
                            holdSecsRow(secs: secs, rowHeight: 44)
                            makeAgainBtn(44)
                        }
                        .padding(.horizontal, 4)
                        .padding(.bottom, 6)
                    }
                    .safeAreaInset(edge: .bottom) {
                        makeLogBtn(44)
                            .padding(.horizontal, 4)
                            .padding(.top, 4)
                            .background(gpBackground.opacity(0.95))
                    }
                } else if useTileLayout {
                    GeometryReader { geo in
                        let h = geo.size.height
                        let spacing: CGFloat = 4
                        let headerReserve: CGFloat = 38
                        let btnH = watchClamp((h - headerReserve - spacing * 2) * 0.42, 40, 46)
                        let tileH = watchClamp(h - headerReserve - btnH - spacing * 2, 44, 68)

                        VStack(spacing: spacing) {
                            holdHeader(multiline: false)
                            Spacer(minLength: 0)
                            HStack(spacing: 4) {
                                if !item.opts.isEmpty {
                                    holdWeightTile(height: tileH)
                                }
                                holdSecsTile(secs: secs, height: tileH)
                            }
                            Spacer(minLength: 0)
                            HStack(spacing: 4) {
                                makeAgainBtn(btnH)
                                makeLogBtn(btnH)
                            }
                        }
                        .padding(.horizontal, 4)
                        .frame(width: geo.size.width, height: geo.size.height)
                    }
                } else {
                    GeometryReader { geo in
                        let h = geo.size.height
                        let spacing: CGFloat = 3
                        let headerReserve: CGFloat = 34
                        let hasWeightRow = !item.opts.isEmpty
                        let rows: CGFloat = hasWeightRow ? 2 : 1
                        let avail = max(0, h - headerReserve - spacing * (rows + 2))
                        let unit = avail / (rows + 1.15)
                        let rowH = watchClamp(unit, 34, 44)
                        let btnH = watchClamp(unit * 1.15, 40, 46)

                        VStack(spacing: spacing) {
                            holdHeader(multiline: false)
                            Spacer(minLength: 0)
                            if hasWeightRow {
                                holdWeightRow(rowHeight: rowH)
                            }
                            holdSecsRow(secs: secs, rowHeight: rowH)
                            Spacer(minLength: 0)
                            HStack(spacing: 4) {
                                makeAgainBtn(btnH)
                                makeLogBtn(btnH)
                            }
                        }
                        .padding(.horizontal, 4)
                        .frame(width: geo.size.width, height: geo.size.height)
                    }
                }
            } else {
                let makeStartBtn: (CGFloat) -> AnyView = { h in
                    AnyView(watchPrimaryButton(
                        title: store.label("hold_start", fallback: "hold_start"),
                        height: h,
                        disabled: actionLocked || store.isSavingHold || isRunning
                    ) {
                        guard !actionLocked, !store.isSavingHold, !isRunning else { return }
                        actionLocked = true
                        store.startHold(item: item, set: set, weight: item.opts.isEmpty ? nil : shownWeight)
                    })
                }

                if isA11y {
                    ScrollView {
                        VStack(spacing: 6) {
                            holdHeader(multiline: true)
                            holdWeightRow(rowHeight: 44)
                        }
                        .padding(.horizontal, 4)
                        .padding(.bottom, 6)
                    }
                    .safeAreaInset(edge: .bottom) {
                        makeStartBtn(44)
                            .padding(.horizontal, 4)
                            .padding(.top, 4)
                            .background(gpBackground.opacity(0.95))
                    }
                } else {
                    GeometryReader { geo in
                        let h = geo.size.height
                        let spacing: CGFloat = 4
                        let rowH = watchClamp(h * 0.28, 34, 44)
                        let btnH = watchClamp(h * 0.28, 40, 46)

                        VStack(spacing: spacing) {
                            holdHeader(multiline: false)
                            Spacer(minLength: 0)
                            if !item.opts.isEmpty {
                                if useTileLayout {
                                    holdWeightTile(height: watchClamp(rowH + 12, 44, 62))
                                } else {
                                    holdWeightRow(rowHeight: rowH)
                                }
                                Spacer(minLength: 0)
                            }
                            makeStartBtn(btnH)
                        }
                        .padding(.horizontal, 4)
                        .frame(width: geo.size.width, height: geo.size.height)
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
        }
        .task(id: actionLocked) {
            guard actionLocked else { return }
            let delay: UInt64 = hasAppeared ? 2_000_000_000 : 700_000_000
            try? await Task.sleep(nanoseconds: delay)
            guard !Task.isCancelled else { return }
            hasAppeared = true
            actionLocked = false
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
    private func holdHeader(multiline: Bool) -> some View {
        VStack(spacing: 1) {
            Text(item.name)
                .font(.caption.weight(.semibold))
                .lineLimit(multiline ? 2 : 1)
                .minimumScaleFactor(0.75)
                .truncationMode(.middle)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .accessibilityLabel(item.name)

            HStack(spacing: 3) {
                Text(setNumberText)
                    .font(.caption2)
                    .foregroundStyle(gpMuted)
                    .lineLimit(multiline ? nil : 1)
                    .minimumScaleFactor(multiline ? 1.0 : 0.72)
                    .multilineTextAlignment(.center)
                WatchPendingIcon(store: store)
            }
        }
    }

    @ViewBuilder
    private func holdWeightRow(rowHeight: CGFloat) -> some View {
        if !item.opts.isEmpty && !isRunning {
            HStack(spacing: 4) {
                watchStepperButton(
                    systemName: "minus",
                    label: store.label("dec_w", fallback: "decrease_weight"),
                    height: rowHeight
                ) { stepWeight(-1) }

                Button { focused = .weight } label: {
                    Text(weightDisplay)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(1)
                        .minimumScaleFactor(0.68)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .frame(height: rowHeight)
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
                .accessibilityLabel(weightA11y)

                watchStepperButton(
                    systemName: "plus",
                    label: store.label("inc_w", fallback: "increase_weight"),
                    height: rowHeight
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

    private func holdWeightTile(height: CGFloat) -> some View {
        Button { focused = .weight } label: {
            Text(weightDisplay)
                .font(.footnote.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.65)
                .frame(maxWidth: .infinity)
                .frame(height: height)
        }
        .buttonStyle(.plain)
        .background {
            RoundedRectangle(cornerRadius: 10)
                .fill(gpSurface)
                .overlay {
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(focused == .weight ? gpLime : Color.clear, lineWidth: 1.5)
                }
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
        .accessibilityLabel(weightA11y)
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: stepWeight(1)
            case .decrement: stepWeight(-1)
            @unknown default: break
            }
        }
    }

    private func holdSecsRow(secs: Int, rowHeight: CGFloat) -> some View {
        HStack(spacing: 4) {
            watchStepperButton(
                systemName: "minus",
                label: store.label("dec_s", fallback: "decrease_seconds"),
                height: rowHeight
            ) { stepSecs(-1) }

            Button { focused = .secs } label: {
                Text(watchFormatDuration(secs))
                    .font(.system(.title3, design: .monospaced).weight(.bold))
                    .foregroundStyle(gpLime)
                    .lineLimit(1)
                    .minimumScaleFactor(0.68)
                    .frame(maxWidth: .infinity)
                    .frame(height: rowHeight)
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
                height: rowHeight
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
    }

    private func holdSecsTile(secs: Int, height: CGFloat) -> some View {
        Button { focused = .secs } label: {
            Text(watchFormatDuration(secs))
                .font(.system(.footnote, design: .monospaced).weight(.bold))
                .foregroundStyle(gpLime)
                .lineLimit(1)
                .minimumScaleFactor(0.65)
                .frame(maxWidth: .infinity)
                .frame(height: height)
        }
        .buttonStyle(.plain)
        .background {
            RoundedRectangle(cornerRadius: 10)
                .fill(gpSurface)
                .overlay {
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(focused == .secs ? gpLime : Color.clear, lineWidth: 1.5)
                }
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
        .accessibilityLabel(store.label("hold_timer_a11y", fallback: "hold_timer_a11y"))
        .accessibilityValue(watchSpokenDuration(secs))
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: stepSecs(1)
            case .decrement: stepSecs(-1)
            @unknown default: break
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
    @State private var hasAppeared: Bool = false
    @FocusState private var focused: Bool

    private var isA11y: Bool {
        dynamicTypeSize.isAccessibilitySize
    }

    private var useTileLayout: Bool {
        dynamicTypeSize >= .xxLarge && !isA11y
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

    private var weightA11y: String {
        store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": weightDisplay])
            .replacingOccurrences(of: "%@", with: weightDisplay)
    }

    var body: some View {
        Group {
            if isA11y {
                ScrollView {
                    VStack(spacing: 6) {
                        header(multiline: true)
                        pickerRow(height: 44)
                    }
                    .padding(.horizontal, 4)
                    .padding(.bottom, 6)
                }
                .safeAreaInset(edge: .bottom) {
                    saveButton(height: 44)
                        .padding(.horizontal, 4)
                        .padding(.top, 4)
                        .background(gpBackground.opacity(0.95))
                }
            } else {
                GeometryReader { geo in
                    let h = geo.size.height
                    let spacing: CGFloat = 4
                    let rowH = watchClamp(h * 0.28, 34, 44)
                    let btnH = watchClamp(h * 0.28, 40, 46)

                    VStack(spacing: spacing) {
                        header(multiline: false)
                        Spacer(minLength: 0)
                        if useTileLayout {
                            pickerTile(height: watchClamp(rowH + 10, 44, 62))
                        } else {
                            pickerRow(height: rowH)
                        }
                        Spacer(minLength: 0)
                        saveButton(height: btnH)
                    }
                    .padding(.horizontal, 4)
                    .frame(width: geo.size.width, height: geo.size.height)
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
        }
        .task(id: locked) {
            guard locked else { return }
            let delay: UInt64 = hasAppeared ? 2_000_000_000 : 700_000_000
            try? await Task.sleep(nanoseconds: delay)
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

    private func header(multiline: Bool) -> some View {
        VStack(spacing: 1) {
            HStack(spacing: 3) {
                Text(store.label("first_title", fallback: "first_title"))
                    .font(.caption2)
                    .foregroundStyle(gpMuted)
                    .multilineTextAlignment(.center)
                    .lineLimit(multiline ? nil : 1)
                WatchPendingIcon(store: store)
            }
            Text(item.name)
                .font(.footnote.weight(.semibold))
                .lineLimit(multiline ? 2 : 1)
                .minimumScaleFactor(0.75)
                .truncationMode(.middle)
                .multilineTextAlignment(.center)
                .accessibilityLabel(item.name)
        }
    }

    private func pickerRow(height: CGFloat) -> some View {
        HStack(spacing: 4) {
            watchStepperButton(
                systemName: "minus",
                label: store.label("dec_w", fallback: "decrease_weight"),
                height: height
            ) { step(-1) }

            Text(weightDisplay)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.68)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .frame(height: height)
                .background {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(gpSurface)
                        .overlay {
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(focused ? gpLime : Color.clear, lineWidth: 1.5)
                        }
                }
                .accessibilityLabel(weightA11y)

            watchStepperButton(
                systemName: "plus",
                label: store.label("inc_w", fallback: "increase_weight"),
                height: height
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
    }

    private func pickerTile(height: CGFloat) -> some View {
        Button { focused = true } label: {
            Text(weightDisplay)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity)
                .frame(height: height)
        }
        .buttonStyle(.plain)
        .background {
            RoundedRectangle(cornerRadius: 10)
                .fill(gpSurface)
                .overlay {
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(focused ? gpLime : Color.clear, lineWidth: 1.5)
                }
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
        .accessibilityLabel(weightA11y)
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: step(1)
            case .decrement: step(-1)
            @unknown default: break
            }
        }
    }

    private func saveButton(height: CGFloat) -> some View {
        watchPrimaryButton(
            title: store.label("save", fallback: "save_button"),
            height: height,
            disabled: locked
        ) {
            guard !locked else { return }
            locked = true
            let shownUnit = draft.unit
            let shownWeight = currentWeight
            let shownSets = WatchFlow.firstSets(from: first, weight: shownWeight)
            store.saveFirstWeight(item: item, weight: shownWeight, unit: shownUnit, sets: shownSets)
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
    @State private var hasAppeared: Bool = false
    @FocusState private var focused: Bool

    private var isA11y: Bool {
        dynamicTypeSize.isAccessibilitySize
    }

    private var useTileLayout: Bool {
        dynamicTypeSize >= .xxLarge && !isA11y
    }

    private var weightDisplay: String {
        "\(draft.value) \(store.viewState.unit)"
    }

    private var weightA11y: String {
        store.formatLabel("weight_a11y", fallback: "weight_a11y", args: ["w": weightDisplay])
            .replacingOccurrences(of: "%@", with: weightDisplay)
    }

    var body: some View {
        Group {
            if isA11y {
                ScrollView {
                    VStack(spacing: 6) {
                        header(multiline: true)
                        pickerRow(height: 44)
                        skipButton(height: 44)
                    }
                    .padding(.horizontal, 4)
                    .padding(.bottom, 6)
                }
                .safeAreaInset(edge: .bottom) {
                    saveButton(height: 44)
                        .padding(.horizontal, 4)
                        .padding(.top, 4)
                        .background(gpBackground.opacity(0.95))
                }
            } else {
                GeometryReader { geo in
                    let h = geo.size.height
                    let spacing: CGFloat = 4
                    let rowH = watchClamp(h * 0.28, 34, 44)
                    let btnH = watchClamp(h * 0.28, 40, 46)

                    VStack(spacing: spacing) {
                        header(multiline: false)
                        Spacer(minLength: 0)
                        if useTileLayout {
                            pickerTile(height: watchClamp(rowH + 10, 44, 62))
                        } else {
                            pickerRow(height: rowH)
                        }
                        Spacer(minLength: 0)
                        HStack(spacing: 4) {
                            skipButton(height: btnH)
                            saveButton(height: btnH)
                        }
                    }
                    .padding(.horizontal, 4)
                    .frame(width: geo.size.width, height: geo.size.height)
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
        }
        .task(id: locked) {
            guard locked else { return }
            let delay: UInt64 = hasAppeared ? 2_000_000_000 : 700_000_000
            try? await Task.sleep(nanoseconds: delay)
            guard !Task.isCancelled else { return }
            hasAppeared = true
            locked = false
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

    private func header(multiline: Bool) -> some View {
        VStack(spacing: 1) {
            HStack(spacing: 3) {
                Text(store.label("base_title", fallback: "base_title"))
                    .font(.caption2)
                    .foregroundStyle(gpMuted)
                    .multilineTextAlignment(.center)
                    .lineLimit(multiline ? nil : 1)
                WatchPendingIcon(store: store)
            }
            Text(machine.name)
                .font(.footnote.weight(.semibold))
                .lineLimit(multiline ? 2 : 1)
                .minimumScaleFactor(0.75)
                .truncationMode(.middle)
                .multilineTextAlignment(.center)
                .accessibilityLabel(machine.name)
        }
    }

    private func pickerRow(height: CGFloat) -> some View {
        HStack(spacing: 4) {
            watchStepperButton(
                systemName: "minus",
                label: store.label("dec_base", fallback: "decrease_base"),
                height: height
            ) { step(-1) }

            Text(weightDisplay)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.68)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .frame(height: height)
                .background {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(gpSurface)
                        .overlay {
                            RoundedRectangle(cornerRadius: 8)
                                .stroke(focused ? gpLime : Color.clear, lineWidth: 1.5)
                        }
                }
                .accessibilityLabel(weightA11y)

            watchStepperButton(
                systemName: "plus",
                label: store.label("inc_base", fallback: "increase_base"),
                height: height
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
    }

    private func pickerTile(height: CGFloat) -> some View {
        Button { focused = true } label: {
            Text(weightDisplay)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
                .frame(maxWidth: .infinity)
                .frame(height: height)
        }
        .buttonStyle(.plain)
        .background {
            RoundedRectangle(cornerRadius: 10)
                .fill(gpSurface)
                .overlay {
                    RoundedRectangle(cornerRadius: 10)
                        .stroke(focused ? gpLime : Color.clear, lineWidth: 1.5)
                }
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
        .accessibilityLabel(weightA11y)
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: step(1)
            case .decrement: step(-1)
            @unknown default: break
            }
        }
    }

    private func skipButton(height: CGFloat) -> some View {
        watchSecondaryButton(
            title: store.label("skip_btn", fallback: "skip_button"),
            height: height,
            disabled: locked
        ) {
            guard !locked else { return }
            locked = true
            store.saveBaseWeight(machine: machine, weight: 0)
        }
    }

    private func saveButton(height: CGFloat) -> some View {
        watchPrimaryButton(
            title: store.label("save", fallback: "save_button"),
            height: height,
            disabled: locked
        ) {
            guard !locked else { return }
            locked = true
            store.saveBaseWeight(machine: machine, weight: Double(draft.value))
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

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var ratingLocked = false

    private var isA11y: Bool {
        dynamicTypeSize.isAccessibilitySize
    }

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
        Group {
            if isA11y {
                ScrollView {
                    VStack(spacing: 6) {
                        HStack(spacing: 3) {
                            Text(store.label("rest", fallback: "rest_title"))
                                .font(.caption2)
                                .foregroundStyle(gpMuted)
                            WatchPendingIcon(store: store)
                        }
                        timerText(font: .system(.title, design: .monospaced).weight(.bold))
                        HStack(spacing: 4) {
                            plus15Button(height: 40)
                            skipRestButton(height: 40)
                        }
                        if let rateItem {
                            rateHeader(rateItem, multiline: true)
                            watchRatingGrid(
                                store: store,
                                options: rirOptions,
                                rowHeight: 40,
                                spacing: 4,
                                disabled: ratingLocked
                            ) { feel in
                                submitRating(rateItem, feel: feel)
                            }
                            skipRatingButton(rateItem, height: 32)
                        } else if let nextLine {
                            nextText(nextLine, multiline: true)
                        }
                    }
                    .padding(.horizontal, 4)
                }
            } else {
                GeometryReader { geo in
                    let h = geo.size.height
                    let spacing: CGFloat = 3
                    let topH = watchClamp(h * 0.22, 34, 40)

                    if let rateItem {
                        let avail = max(0, h - topH - 18 - spacing * 4)
                        let gridRowH = watchClamp(avail * 0.37, 28, 38)
                        let skipH = watchClamp(avail * 0.24, 24, 28)

                        VStack(spacing: spacing) {
                            topBar(height: topH)
                            rateHeader(rateItem, multiline: false)
                            watchRatingGrid(
                                store: store,
                                options: rirOptions,
                                rowHeight: gridRowH,
                                spacing: spacing,
                                disabled: ratingLocked
                            ) { feel in
                                submitRating(rateItem, feel: feel)
                            }
                            skipRatingButton(rateItem, height: skipH)
                        }
                        .padding(.horizontal, 4)
                        .frame(width: geo.size.width, height: geo.size.height)
                    } else {
                        VStack(spacing: 6) {
                            HStack(spacing: 3) {
                                Text(store.label("rest", fallback: "rest_title"))
                                    .font(.caption2)
                                    .foregroundStyle(gpMuted)
                                WatchPendingIcon(store: store)
                            }
                            Spacer(minLength: 0)
                            topBar(height: watchClamp(h * 0.26, 38, 46))
                            Spacer(minLength: 0)
                            if let nextLine {
                                nextText(nextLine, multiline: false)
                            }
                        }
                        .padding(.horizontal, 4)
                        .frame(width: geo.size.width, height: geo.size.height)
                    }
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
            try? await Task.sleep(nanoseconds: 2_000_000_000)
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

    private func topBar(height: CGFloat) -> some View {
        HStack(spacing: 4) {
            timerText(font: .system(.title3, design: .monospaced).weight(.bold))
                .frame(maxWidth: .infinity, alignment: .leading)
                .layoutPriority(1)
            plus15Button(height: height)
                .frame(width: 48)
            skipRestButton(height: height)
                .frame(minWidth: 48, maxWidth: 62)
        }
    }

    private func timerText(font: Font) -> some View {
        TimelineView(.periodic(from: .now, by: 1.0)) { context in
            let remainingSecs = max(0, Int(ceil(endDate.timeIntervalSince(context.date))))
            Text(timerInterval: context.date...max(context.date, endDate), countsDown: true)
                .font(font)
                .foregroundStyle(gpLime)
                .lineLimit(1)
                .minimumScaleFactor(0.65)
                .accessibilityLabel(store.label("rest_timer_a11y", fallback: "rest_timer_a11y"))
                .accessibilityValue(watchSpokenDuration(remainingSecs))
        }
    }

    private func plus15Button(height: CGFloat) -> some View {
        watchSecondaryButton(
            title: store.label("plus15", fallback: "add_15s"),
            height: height,
            accessibilityLabel: store.label("add15_a11y", fallback: "add_15s_a11y")
        ) {
            store.addRest(ref: ref, secs: 15)
        }
    }

    private func skipRestButton(height: CGFloat) -> some View {
        watchPrimaryButton(
            title: store.label("skip", fallback: "skip_button"),
            height: height,
            disabled: false
        ) {
            store.skipRest(ref: ref)
        }
    }

    private func rateHeader(_ item: WatchItem, multiline: Bool) -> some View {
        HStack(spacing: 3) {
            Text(item.name)
                .font(.caption.weight(.semibold))
                .lineLimit(multiline ? 2 : 1)
                .minimumScaleFactor(0.75)
                .truncationMode(.middle)
                .multilineTextAlignment(.center)
            WatchPendingIcon(store: store)
        }
    }

    private func skipRatingButton(_ item: WatchItem, height: CGFloat) -> some View {
        watchSecondaryButton(
            title: store.label("skip_rating", fallback: "skip_rating"),
            height: height,
            disabled: ratingLocked,
            font: .caption2.weight(.semibold)
        ) {
            submitRating(item, feel: nil)
        }
    }

    private func nextText(_ text: String, multiline: Bool) -> some View {
        Text(text)
            .font(.caption2)
            .foregroundStyle(gpMuted)
            .lineLimit(multiline ? 3 : 2)
            .minimumScaleFactor(0.78)
            .multilineTextAlignment(.center)
    }

    private func submitRating(_ item: WatchItem, feel: String?) {
        guard !ratingLocked else { return }
        ratingLocked = true
        store.rateItem(item, feel: feel)
    }
}

private struct RateView: View {
    @ObservedObject var store: WatchStore
    let title: String
    let prompt: String
    let options: [FeelOption]
    let onSelect: (String) -> Void
    var onSkip: (() -> Void)? = nil

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var locked = true
    @State private var hasAppeared = false

    private var isA11y: Bool {
        dynamicTypeSize.isAccessibilitySize
    }

    var body: some View {
        Group {
            if isA11y {
                ScrollView {
                    VStack(spacing: 6) {
                        header(multiline: true)
                        watchRatingGrid(
                            store: store,
                            options: options,
                            rowHeight: 42,
                            spacing: 4,
                            disabled: locked
                        ) { feel in
                            select(feel)
                        }
                        if let onSkip {
                            skipButton(height: 36, action: onSkip)
                        }
                    }
                    .padding(.horizontal, 4)
                }
            } else {
                GeometryReader { geo in
                    let h = geo.size.height
                    let spacing: CGFloat = 3
                    let headerReserve: CGFloat = 34
                    let hasSkip = (onSkip != nil)
                    let avail = max(0, h - headerReserve - spacing * (hasSkip ? 4 : 3))
                    let rowH = watchClamp(avail * (hasSkip ? 0.37 : 0.46), 34, 44)
                    let skipH = watchClamp(avail * 0.24, 26, 32)

                    VStack(spacing: spacing) {
                        header(multiline: false)
                        Spacer(minLength: 0)
                        watchRatingGrid(
                            store: store,
                            options: options,
                            rowHeight: rowH,
                            spacing: spacing,
                            disabled: locked
                        ) { feel in
                            select(feel)
                        }
                        if let onSkip {
                            skipButton(height: skipH, action: onSkip)
                        }
                    }
                    .padding(.horizontal, 4)
                    .frame(width: geo.size.width, height: geo.size.height)
                }
            }
        }
        .onAppear {
            locked = true
        }
        .task(id: locked) {
            guard locked else { return }
            let delay: UInt64 = hasAppeared ? 2_000_000_000 : 700_000_000
            try? await Task.sleep(nanoseconds: delay)
            guard !Task.isCancelled else { return }
            hasAppeared = true
            locked = false
        }
        .onChange(of: store.saveErrorCount) { _, _ in
            locked = false
        }
    }

    private func header(multiline: Bool) -> some View {
        VStack(spacing: 1) {
            HStack(spacing: 3) {
                Text(title)
                    .font(.caption.weight(.semibold))
                    .lineLimit(multiline ? 2 : 1)
                    .minimumScaleFactor(0.75)
                    .truncationMode(.middle)
                    .multilineTextAlignment(.center)
                WatchPendingIcon(store: store)
            }
            Text(prompt)
                .font(.caption2)
                .foregroundStyle(gpMuted)
                .lineLimit(multiline ? nil : 1)
                .minimumScaleFactor(0.75)
                .multilineTextAlignment(.center)
        }
    }

    private func skipButton(height: CGFloat, action: @escaping () -> Void) -> some View {
        watchSecondaryButton(
            title: store.label("skip_rating", fallback: "skip_rating"),
            height: height,
            disabled: locked,
            font: .caption2.weight(.semibold)
        ) {
            guard !locked else { return }
            locked = true
            action()
        }
    }

    private func select(_ feel: String) {
        guard !locked else { return }
        locked = true
        onSelect(feel)
    }
}
