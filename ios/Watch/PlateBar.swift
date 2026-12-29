import SwiftUI

/// Barbell sleeve progress bar showing each set as an upright plate.
/// Done: solid lime. Current: white outline, taller. To come: short and dim.
/// Warm-ups are thin/small; drop sets are short. Fits up to 16 sets.
struct PlateBar: View {
    let sets: [WatchSet]
    let currentSetID: String?
    var supersetPosition: (pos: Int, total: Int)? = nil
    var allDone: Bool = false

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isLuminanceReduced) private var isLuminanceReduced
    @State private var slidingIndex: Int? = nil

    private var doneCount: Int {
        allDone ? sets.count : sets.filter(\.done).count
    }

    private var currentIndex: Int? {
        if allDone { return nil }
        if let currentSetID, let idx = sets.firstIndex(where: { $0.u == currentSetID }) {
            return idx
        }
        return nil
    }

    var body: some View {
        HStack(spacing: 6) {
            GeometryReader { geo in
                let count = max(1, min(sets.count, 16))
                let visibleSets = Array(sets.prefix(16))
                let totalW = max(1, geo.size.width)
                let gap: CGFloat = count > 10 ? 2 : (count > 6 ? 3 : 4)
                let maxPlateW: CGFloat = 10
                let plateW = max(3, min(maxPlateW, (totalW - gap * CGFloat(count - 1)) / CGFloat(count)))

                ZStack {
                    // Barbell sleeve
                    Rectangle()
                        .fill(GPTheme.quiet.opacity(isLuminanceReduced ? 0.25 : 0.42))
                        .frame(height: 2)

                    // Plates
                    HStack(spacing: gap) {
                        ForEach(Array(visibleSets.enumerated()), id: \.element.u) { idx, s in
                            let isDone = allDone || s.done
                            let isCurrent = !isDone && (currentIndex == idx)
                            let w = plateWidth(for: s, base: plateW)
                            let h = plateHeight(for: s, isCurrent: isCurrent, isDone: isDone)
                            let isSliding = (slidingIndex == idx) && !reduceMotion

                            RoundedRectangle(cornerRadius: min(2, w / 2), style: .continuous)
                                .fill(plateFill(isDone: isDone, isCurrent: isCurrent))
                                .overlay {
                                    if isCurrent {
                                        RoundedRectangle(cornerRadius: min(2, w / 2), style: .continuous)
                                            .stroke(isLuminanceReduced ? .white.opacity(0.6) : .white, lineWidth: 1.5)
                                    }
                                }
                                .frame(width: w, height: h)
                                .offset(x: isSliding ? 18 : 0)
                                .opacity(isSliding ? 0.2 : 1.0)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .center)
                }
                .frame(width: totalW, height: geo.size.height)
            }
            .frame(height: 14)

            if let supersetPosition {
                Text("\(supersetPosition.pos)/\(supersetPosition.total)")
                    .font(.system(size: 11, weight: .bold).monospacedDigit())
                    .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.55) : GPTheme.quiet)
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
        .onChange(of: doneCount) { oldCount, newCount in
            guard !reduceMotion, newCount > oldCount else { return }
            if let newestDoneIdx = sets.lastIndex(where: \.done) {
                slidingIndex = newestDoneIdx
                withAnimation(.easeOut(duration: 0.28)) {
                    slidingIndex = nil
                }
            }
        }
    }

    private func plateWidth(for set: WatchSet, base: CGFloat) -> CGFloat {
        if set.t == "w" {
            return max(2.5, base * 0.6)
        }
        return base
    }

    private func plateHeight(for set: WatchSet, isCurrent: Bool, isDone: Bool) -> CGFloat {
        if set.t == "w" {
            return isCurrent ? 9 : 7
        }
        if set.t == "d" {
            return isCurrent ? 11 : 8
        }
        if isCurrent { return 14 }
        return isDone ? 12 : 8
    }

    private func plateFill(isDone: Bool, isCurrent: Bool) -> Color {
        if isDone {
            return isLuminanceReduced ? .white.opacity(0.55) : GPTheme.lime
        }
        if isCurrent {
            return GPTheme.background
        }
        return GPTheme.quiet.opacity(isLuminanceReduced ? 0.22 : 0.34)
    }

    private var accessibilityText: String {
        let total = max(1, sets.count)
        let current = allDone ? total : ((currentIndex ?? doneCount) + 1)
        let clampedCurrent = min(max(1, current), total)
        if let supersetPosition {
            return String(
                format: NSLocalizedString("set_of_superset_a11y", comment: ""),
                clampedCurrent,
                total,
                supersetPosition.pos,
                supersetPosition.total
            )
        }
        return String(format: NSLocalizedString("set_progress", comment: ""), clampedCurrent, total)
    }
}
