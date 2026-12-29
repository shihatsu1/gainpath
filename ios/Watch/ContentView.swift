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
        switch store.screen {
        case .waiting:
            StatusMessageView(
                icon: "iphone",
                title: store.label("waiting", fallback: "waiting_message"),
                subtitle: nil
            )
        case .onPhone(let item):
            StatusMessageView(
                icon: "iphone.and.arrow.forward",
                title: store.label("on_phone", fallback: "continue_on_phone"),
                subtitle: item?.name
            )
        case .set(let item, let set):
            SetEntryView(store: store, item: item, set: set)
                .id(set.u)
        case .rest(let until, let ref, let rateItem, let next):
            RestTimerView(
                store: store,
                until: until,
                ref: ref,
                rateItem: rateItem,
                next: next
            )
        case .rate(let item):
            RateView(
                store: store,
                title: item.name,
                prompt: store.label("rate_q", fallback: "rate_prompt"),
                options: rirOptions,
                onSelect: { feel in store.rateItem(item, feel: feel) }
            )
            .id("rate-\(item.u)")
        case .overall:
            RateView(
                store: store,
                title: store.label("overall_title", fallback: "overall_title"),
                prompt: store.label("overall_q", fallback: "overall_prompt"),
                options: overallOptions,
                onSelect: { feel in store.finishWorkout(feel: feel) }
            )
            .id("overall")
        case .finished:
            StatusMessageView(
                icon: "checkmark.circle.fill",
                title: store.isConfirmedSaved
                    ? store.label("saved", fallback: "saved_confirmed")
                    : store.label("saved_on_watch", fallback: "saved_on_watch"),
                subtitle: nil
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

private struct SetEntryView: View {
    @ObservedObject var store: WatchStore
    let item: WatchItem
    let set: WatchSet

    enum Field {
        case weight
        case reps
    }

    @FocusState private var focused: Field?
    @State private var draft = WatchFlow.SetDraft(shownWeight: 0, opts: [], reps: 0, unit: "kg")
    @State private var crownWeight: Double = 0
    @State private var crownReps: Double = 0
    @State private var syncingDraft: Bool = false
    @State private var logLocked: Bool = true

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
        VStack(spacing: 3) {
            Text(item.name)
                .font(.caption.weight(.semibold))
                .lineLimit(1)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)

            Text(setNumberText)
                .font(.caption2)
                .foregroundStyle(gpMuted)
                .lineLimit(1)
                .minimumScaleFactor(0.8)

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
                .frame(minHeight: 38)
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
                    .frame(minHeight: 38)
            }
            .buttonStyle(.borderedProminent)
            .tint(gpLime)
            .disabled(logLocked)
            .accessibilityLabel(store.label("log", fallback: "log_button"))
        }
        .padding(.horizontal, 4)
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
            Button(action: onMinus) {
                Image(systemName: "minus")
                    .font(.caption.weight(.bold))
                    .frame(width: 38, height: 38)
            }
            .buttonStyle(.plain)
            .background(gpSurface, in: RoundedRectangle(cornerRadius: 8))
            .accessibilityLabel(minusLabel)

            Button(action: onFocus) {
                Text(value)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.72)
                    .frame(maxWidth: .infinity, minHeight: 38)
            }
            .buttonStyle(.plain)
            .background(
                RoundedRectangle(cornerRadius: 8)
                    .fill(gpSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: 8)
                            .stroke(isFocused ? gpLime : Color.clear, lineWidth: 1.5)
                    )
            )

            Button(action: onPlus) {
                Image(systemName: "plus")
                    .font(.caption.weight(.bold))
                    .frame(width: 38, height: 38)
            }
            .buttonStyle(.plain)
            .background(gpSurface, in: RoundedRectangle(cornerRadius: 8))
            .accessibilityLabel(plusLabel)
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
                if let rateItem {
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
                }

                Text(store.label("rest", fallback: "rest_title"))
                    .font(.caption2)
                    .foregroundStyle(gpMuted)

                Text(timerInterval: Date()...max(Date(), endDate), countsDown: true)
                    .font(.system(.title, design: .monospaced).weight(.bold))
                    .foregroundStyle(gpLime)
                    .multilineTextAlignment(.center)
                    .accessibilityLabel(store.label("rest_timer_a11y", fallback: "rest_timer_a11y"))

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
