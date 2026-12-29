import SwiftUI

/// Visual tokens and shared instrument primitives for the GainPath watch app.
enum GPTheme {
    static let background = Color(red: 12.0 / 255.0, green: 21.0 / 255.0, blue: 18.0 / 255.0)
    static let lime = Color(red: 198.0 / 255.0, green: 242.0 / 255.0, blue: 78.0 / 255.0)
    static let ink = Color(red: 12.0 / 255.0, green: 21.0 / 255.0, blue: 18.0 / 255.0)
    static let quiet = Color(red: 157.0 / 255.0, green: 176.0 / 255.0, blue: 166.0 / 255.0)
    static let restFill = Color(red: 30.0 / 255.0, green: 58.0 / 255.0, blue: 40.0 / 255.0)
    static let glass = Color.white.opacity(0.14)
    static let hairline = Color.white.opacity(0.12)

    static let rateEasy = Color(red: 30.0 / 255.0, green: 58.0 / 255.0, blue: 40.0 / 255.0)   // #1E3A28
    static let rateGood = Color(red: 47.0 / 255.0, green: 74.0 / 255.0, blue: 31.0 / 255.0)   // #2F4A1F
    static let rateHard = Color(red: 90.0 / 255.0, green: 74.0 / 255.0, blue: 23.0 / 255.0)   // #5A4A17
    static let rateMax = Color(red: 107.0 / 255.0, green: 42.0 / 255.0, blue: 30.0 / 255.0)   // #6B2A1E

    /// Approximate concentric bottom corner radius for 41 mm and 45 mm watch displays.
    static func bottomCornerRadius(for width: CGFloat) -> CGFloat {
        max(34, min(46, width * 0.215))
    }

    /// Numeral font size tuned for 41 mm (~176 pt) vs 45 mm (~198 pt) watches.
    static func dualDrumSize(for width: CGFloat) -> CGFloat {
        width >= 188 ? 44 : 40
    }
}

// MARK: - Formatting helpers

func watchGroupPosition(item: WatchItem, items: [WatchItem]) -> (pos: Int, total: Int)? {
    guard let g = item.g, let ge = item.ge, ge > g,
          let idx = items.firstIndex(where: { $0.u == item.u }),
          idx >= g, idx <= ge else {
        return nil
    }
    return (idx - g + 1, ge - g + 1)
}

func watchFormatDuration(_ seconds: Int) -> String {
    let s = max(0, seconds)
    return String(format: "%d:%02d", s / 60, s % 60)
}

func watchSpokenDuration(_ seconds: Int) -> String {
    let clamped = max(0, seconds)
    let formatter = DateComponentsFormatter()
    formatter.allowedUnits = clamped >= 60 ? [.minute, .second] : [.second]
    formatter.unitsStyle = .full
    formatter.zeroFormattingBehavior = .dropLeading
    return formatter.string(from: TimeInterval(clamped)) ?? watchFormatDuration(clamped)
}

func watchFormatNumber(_ value: Double) -> String {
    if value.rounded() == value {
        return String(Int(value))
    }
    return String(format: "%.1f", value)
}

func watchSetDisplayWeight(item: WatchItem, set: WatchSet, unit: String) -> String {
    if let wl = set.wl, !wl.isEmpty {
        return wl
    }
    let shown = max(0, set.w - item.base)
    return "\(watchFormatNumber(shown)) \(unit)"
}

// MARK: - Shared top-bar status items

struct HeartRateBadge: View {
    @ObservedObject var store: WatchStore
    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    var body: some View {
        HStack(spacing: 4) {
            if store.viewState.paused {
                Text(store.label("paused", fallback: "paused_badge"))
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.lime)
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
            } else if let hr = store.workout.heartRateBPM {
                HStack(spacing: 2) {
                    Image(systemName: "heart.fill")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.quiet)
                    Text("\(Int(hr.rounded()))")
                        .font(.system(size: 12, weight: .bold).monospacedDigit())
                        .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : .white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)
                }
                .accessibilityLabel(
                    store.formatLabel("bpm", fallback: "hr_format", args: ["n": String(Int(hr.rounded()))])
                        .replacingOccurrences(of: "%d", with: String(Int(hr.rounded())))
                )
            }
            WatchPendingIcon(store: store)
        }
    }
}

struct WatchPendingIcon: View {
    @ObservedObject var store: WatchStore
    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    var body: some View {
        if store.pendingCount > 0 {
            Image(systemName: "icloud.slash")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.lime)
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

// MARK: - Bottom full-width action bar

struct BottomBarButton: View {
    let title: String
    var disabled: Bool = false
    var screenWidth: CGFloat = 184
    var height: CGFloat = 44
    var leadingIcon: String? = nil
    var leadingLabel: String? = nil
    var leadingDisabled: Bool = false
    var leadingAction: (() -> Void)? = nil
    var accessibilityLabel: String? = nil
    let action: () -> Void

    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    private var cornerR: CGFloat {
        GPTheme.bottomCornerRadius(for: screenWidth)
    }

    var body: some View {
        let shape = UnevenRoundedRectangle(
            topLeadingRadius: 12,
            bottomLeadingRadius: cornerR,
            bottomTrailingRadius: cornerR,
            topTrailingRadius: 12,
            style: .continuous
        )

        HStack(spacing: 4) {
            if let leadingIcon, let leadingAction {
                Button(action: { SwipeGuard.press(leadingAction) }) {
                    Image(systemName: leadingIcon)
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : .white)
                        .frame(width: max(42, height), height: max(42, height))
                        .background {
                            Circle()
                                .fill(isLuminanceReduced ? Color.clear : GPTheme.glass)
                                .overlay {
                                    if isLuminanceReduced {
                                        Circle().stroke(GPTheme.quiet.opacity(0.35), lineWidth: 1)
                                    }
                                }
                        }
                        .contentShape(Circle())
                }
                .buttonStyle(TapStyle())
                .disabled(leadingDisabled)
                .opacity(leadingDisabled ? 0.45 : 1.0)
                .accessibilityLabel(leadingLabel ?? leadingIcon)
            }

            Button(action: { SwipeGuard.press(action) }) {
                Text(title)
                    .font(.system(size: 18, weight: .bold))
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.7) : GPTheme.ink)
                    .frame(maxWidth: .infinity)
                    .frame(height: max(42, height))
                    .background {
                        if isLuminanceReduced {
                            shape
                                .fill(Color.clear)
                                .overlay {
                                    shape.stroke(GPTheme.quiet.opacity(0.4), lineWidth: 1.5)
                                }
                        } else {
                            shape.fill(GPTheme.lime.opacity(disabled ? 0.42 : 1.0))
                        }
                    }
                    .contentShape(shape)
            }
            .buttonStyle(TapStyle())
            .disabled(disabled)
            .accessibilityLabel(accessibilityLabel ?? title)
        }
        .padding(.horizontal, 2)
    }
}

// MARK: - Round corner button (Rest +15 / Skip)

struct RoundActionButton: View {
    var title: String? = nil
    var systemName: String? = nil
    var filledLime: Bool = false
    var size: CGFloat = 46
    var accessibilityLabel: String
    var disabled: Bool = false
    let action: () -> Void

    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    var body: some View {
        Button(action: { SwipeGuard.press(action) }) {
            Group {
                if let systemName {
                    Image(systemName: systemName)
                        .font(.system(size: 17, weight: .bold))
                } else if let title {
                    Text(title)
                        .font(.system(size: 14, weight: .bold).monospacedDigit())
                        .lineLimit(1)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)
                }
            }
            .foregroundStyle(foregroundColor)
            .frame(width: size, height: size)
            .background {
                Circle()
                    .fill(backgroundColor)
                    .overlay {
                        if isLuminanceReduced {
                            Circle().stroke(GPTheme.quiet.opacity(0.35), lineWidth: 1)
                        }
                    }
            }
            .contentShape(Circle())
        }
        .buttonStyle(TapStyle())
        .disabled(disabled)
        .opacity(disabled ? 0.45 : 1.0)
        .accessibilityLabel(accessibilityLabel)
    }

    private var foregroundColor: Color {
        if isLuminanceReduced { return GPTheme.quiet.opacity(0.7) }
        return filledLime ? GPTheme.ink : .white
    }

    private var backgroundColor: Color {
        if isLuminanceReduced { return .clear }
        return filledLime ? GPTheme.lime : GPTheme.glass
    }
}

// MARK: - Exercise name header

struct ExerciseNameHeader: View {
    let name: String
    var size: CGFloat = 15

    var body: some View {
        Text(name)
            .font(.system(size: size, weight: .bold).width(.condensed))
            .foregroundStyle(.white)
            .lineLimit(2)
            .minimumScaleFactor(0.45)
            .allowsTightening(true)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true) // the drums give way, never the name
            .frame(maxWidth: .infinity)
            .accessibilityLabel(name)
    }
}

// MARK: - Status screen

struct StatusMessageView: View {
    let icon: String
    let title: String
    let subtitle: String?

    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: icon)
                .font(.system(size: 26, weight: .semibold))
                .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.6) : GPTheme.lime)
                .accessibilityHidden(true)
            Text(title)
                .font(.system(size: 16, weight: .bold).width(.condensed))
                .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.7) : .white)
                .lineLimit(3)
                .minimumScaleFactor(0.45)
                .allowsTightening(true)
                .multilineTextAlignment(.center)
            if let subtitle, !subtitle.isEmpty {
                Text(subtitle)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(GPTheme.quiet)
                    .lineLimit(2)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .multilineTextAlignment(.center)
            }
        }
        .padding(.horizontal, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// MARK: - Quarter-split rating block

struct QuarterRatingOption: Identifiable {
    let id: String
    let display: String
    let a11yLabel: String
    let tint: Color
}

struct QuarterRatingGrid: View {
    let options: [QuarterRatingOption]
    let numeric: Bool
    let disabled: Bool
    let screenWidth: CGFloat
    let onSelect: (String) -> Void

    @Environment(\.isLuminanceReduced) private var isLuminanceReduced
    @State private var flashingID: String? = nil

    private var gap: CGFloat { 2 }
    private var topR: CGFloat { 12 }
    private var bottomR: CGFloat { GPTheme.bottomCornerRadius(for: screenWidth) }

    var body: some View {
        VStack(spacing: gap) {
            HStack(spacing: gap) {
                quarterCell(index: 0, tl: topR, tr: 4, bl: 4, br: 4)
                quarterCell(index: 1, tl: 4, tr: topR, bl: 4, br: 4)
            }
            HStack(spacing: gap) {
                quarterCell(index: 2, tl: 4, tr: 4, bl: bottomR, br: 4)
                quarterCell(index: 3, tl: 4, tr: 4, bl: 4, br: bottomR)
            }
        }
        .padding(.horizontal, 2)
    }

    @ViewBuilder
    private func quarterCell(index: Int, tl: CGFloat, tr: CGFloat, bl: CGFloat, br: CGFloat) -> some View {
        if index < options.count {
            let option = options[index]
            let isFlashing = (flashingID == option.id) && !isLuminanceReduced
            let shape = UnevenRoundedRectangle(
                topLeadingRadius: tl,
                bottomLeadingRadius: bl,
                bottomTrailingRadius: br,
                topTrailingRadius: tr,
                style: .continuous
            )

            Button {
                guard !disabled else { return }
                var pressed = false
                SwipeGuard.press { pressed = true }
                guard pressed else { return }
                flashingID = option.id
                onSelect(option.id)
                Task { @MainActor in
                    try? await Task.sleep(for: .milliseconds(160))
                    if flashingID == option.id {
                        flashingID = nil
                    }
                }
            } label: {
                Text(option.display)
                    .font(
                        numeric
                            ? .system(size: 34, weight: .black).width(.compressed).monospacedDigit()
                            : .system(size: 17, weight: .bold).width(.condensed)
                    )
                    .foregroundStyle(isFlashing ? GPTheme.ink : (isLuminanceReduced ? .white.opacity(0.6) : .white))
                    .lineLimit(numeric ? 1 : 2)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 6)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background {
                        shape.fill(
                            isFlashing
                                ? GPTheme.lime
                                : (isLuminanceReduced ? option.tint.opacity(0.35) : option.tint)
                        )
                    }
                    .contentShape(shape)
            }
            .buttonStyle(TapStyle())
            .disabled(disabled)
            .opacity(disabled && !isFlashing ? 0.6 : 1.0)
            .accessibilityLabel(option.a11yLabel)
        }
    }
}
