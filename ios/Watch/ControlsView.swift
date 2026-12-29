import SwiftUI

/// Workout controls page shown on either side of the running workout (swipe left or right).
struct ControlsView: View {
    @ObservedObject var store: WatchStore
    let onFinish: () -> Void
    let onCancel: () -> Void

    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    private var counts: (done: Int, total: Int) {
        WatchFlow.setCounts(in: store.viewState)
    }

    private var isPaused: Bool {
        store.viewState.paused
    }

    private var setsLine: String {
        store.formatLabel(
            "sets_count",
            fallback: "sets_count_format",
            args: ["i": "\(counts.done)", "n": "\(counts.total)"]
        )
        .replacingOccurrences(of: "%1$d", with: "\(counts.done)")
        .replacingOccurrences(of: "%2$d", with: "\(counts.total)")
    }

    var body: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 2)

            TimelineView(.periodic(from: .now, by: (isPaused || isLuminanceReduced) ? 60.0 : 1.0)) { context in
                let elapsed = WatchFlow.elapsedSeconds(
                    for: store.viewState,
                    now: context.date.timeIntervalSince1970 * 1000.0
                )
                Text(isLuminanceReduced ? "\(elapsed / 60):--" : watchFormatDuration(elapsed))
                    .font(.system(size: 40, weight: .black).width(.compressed).monospacedDigit())
                    .foregroundStyle(isLuminanceReduced ? .white.opacity(0.6) : (isPaused ? GPTheme.lime : .white))
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
            }

            Text(isPaused ? store.label("paused", fallback: "paused_badge") : setsLine)
                .font(.system(size: 12, weight: isPaused ? .bold : .medium).monospacedDigit())
                .foregroundStyle(
                    isPaused
                        ? (isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.lime)
                        : (isLuminanceReduced ? GPTheme.quiet.opacity(0.5) : GPTheme.quiet)
                )
                .lineLimit(1)
                .minimumScaleFactor(0.45)
                .allowsTightening(true)
                .padding(.top, 1)

            Spacer(minLength: 8)

            HStack(alignment: .top, spacing: 6) {
                controlItem(
                    label: store.label("cancel", fallback: "cancel_short"),
                    labelColor: GPTheme.quiet
                ) {
                    RoundControlButton(
                        systemName: "xmark",
                        size: 50,
                        iconSize: 18,
                        fill: GPTheme.rateMax,
                        iconColor: .white,
                        accessibilityLabel: store.label("cancel", fallback: "cancel_short"),
                        action: onCancel
                    )
                }

                controlItem(
                    label: isPaused
                        ? store.label("resume", fallback: "resume_button")
                        : store.label("pause", fallback: "pause_button"),
                    labelColor: .white
                ) {
                    RoundControlButton(
                        systemName: isPaused ? "play.fill" : "pause.fill",
                        size: 74,
                        iconSize: 28,
                        fill: GPTheme.lime,
                        iconColor: GPTheme.ink,
                        accessibilityLabel: isPaused
                            ? store.label("resume", fallback: "resume_button")
                            : store.label("pause", fallback: "pause_button")
                    ) {
                        if isPaused {
                            store.resumeWorkout()
                        } else {
                            store.pauseWorkout()
                        }
                    }
                }

                controlItem(
                    label: store.label("finish", fallback: "finish_short"),
                    labelColor: GPTheme.quiet
                ) {
                    RoundControlButton(
                        systemName: "flag.checkered",
                        size: 50,
                        iconSize: 18,
                        fill: GPTheme.glass,
                        iconColor: .white,
                        disabled: counts.done == 0,
                        accessibilityLabel: store.label("finish", fallback: "finish_short"),
                        action: onFinish
                    )
                }
            }
            .padding(.horizontal, 2)

            Spacer(minLength: 6)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .corner {
            HeartRateBadge(store: store)
        }
    }

    private func controlItem<B: View>(
        label: String,
        labelColor: Color,
        @ViewBuilder button: () -> B
    ) -> some View {
        VStack(spacing: 4) {
            button()
            Text(label)
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.55) : labelColor)
                .lineLimit(1)
                .minimumScaleFactor(0.45)
                .allowsTightening(true)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity)
    }
}

private struct RoundControlButton: View {
    let systemName: String
    let size: CGFloat
    let iconSize: CGFloat
    let fill: Color
    let iconColor: Color
    var disabled: Bool = false
    let accessibilityLabel: String
    let action: () -> Void

    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    var body: some View {
        Button(action: { SwipeGuard.press(action) }) {
            Image(systemName: systemName)
                .font(.system(size: iconSize, weight: .bold))
                .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.7) : iconColor)
                .frame(width: size, height: size)
                .background {
                    Circle()
                        .fill(isLuminanceReduced ? Color.clear : fill)
                        .overlay {
                            if isLuminanceReduced {
                                Circle().stroke(GPTheme.quiet.opacity(0.4), lineWidth: 1.5)
                            }
                        }
                }
                .contentShape(Circle())
        }
        .buttonStyle(TapStyle())
        .disabled(disabled)
        .opacity(disabled ? 0.4 : 1.0)
        .accessibilityLabel(accessibilityLabel)
    }
}

/// Full-screen confirmation before cancelling the running workout.
struct CancelConfirmView: View {
    @ObservedObject var store: WatchStore
    let onConfirm: () -> Void
    let onKeep: () -> Void

    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    private var doneCount: Int {
        WatchFlow.setCounts(in: store.viewState).done
    }

    private var lostLine: String? {
        if doneCount <= 0 { return nil }
        if doneCount == 1 {
            return store.label("cancel_lost_1", fallback: "cancel_lost_1")
        }
        return store.formatLabel(
            "cancel_lost_n",
            fallback: "cancel_lost_n",
            args: ["n": "\(doneCount)"]
        ).replacingOccurrences(of: "%d", with: "\(doneCount)")
    }

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 6) {
                Spacer(minLength: 4)

                Text(store.label("cancel_title", fallback: "cancel_confirm_title"))
                    .font(.system(size: 20, weight: .black).width(.compressed))
                    .foregroundStyle(isLuminanceReduced ? .white.opacity(0.7) : .white)
                    .lineLimit(2)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 10)

                if let lostLine {
                    Text(lostLine)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(GPTheme.quiet)
                        .lineLimit(2)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 10)
                }

                Spacer(minLength: 0)

                Button(action: onConfirm) {
                    Text(store.label("cancel_confirm", fallback: "cancel_confirm_button"))
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.7) : Color(red: 1.0, green: 0.38, blue: 0.36))
                        .lineLimit(1)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(TapStyle())

                BottomBarButton(
                    title: store.label("keep_training", fallback: "keep_training"),
                    screenWidth: geo.size.width,
                    action: onKeep
                )
            }
            .frame(width: geo.size.width, height: geo.size.height)
        }
    }
}
