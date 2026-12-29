import SwiftUI
import WatchKit

/// Vertical rollable numeral drum with finger flick, Digital Crown, and combination-lock focus notches.
struct Drum: View {
    let count: Int
    let label: (Int) -> String
    @Binding var index: Int
    let isFocused: Bool
    var unit: String = ""
    let accessibilityLabel: String
    var accessibilityValue: ((Int) -> String)? = nil
    var numeralSize: CGFloat = 42
    var onFocus: () -> Void = {}
    var onUserChange: ((Int) -> Void)? = nil

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    private enum DragAxis {
        case none
        case vertical
        case horizontal
    }

    /// Row distance: rows move closer together when the drum gets less height, so the neighbours always show.
    @State private var pitch: CGFloat = 34
    @State private var dragOffset: CGFloat = 0
    @State private var dragStartIndex: Int = 0
    @State private var isDragging: Bool = false
    @State private var dragAxis: DragAxis = .none
    @State private var lastStepIndex: Int = 0
    @State private var lastHapticTime: TimeInterval = 0
    @State private var crownValue: Double = 0
    @State private var syncingCrown: Bool = false
    @FocusState private var crownFocused: Bool

    private static func pitch(for height: CGFloat) -> CGFloat {
        max(24, min(37, height / 2.5))
    }

    private var safeCount: Int { max(1, count) }

    private var clampedIndex: Int {
        min(max(0, index), safeCount - 1)
    }

    /// Fractional offset in rows from `clampedIndex` while dragging.
    private var virtualPosition: CGFloat {
        if isDragging {
            return CGFloat(dragStartIndex) - dragOffset / pitch
        }
        return CGFloat(clampedIndex)
    }

    private var visibleRange: ClosedRange<Int> {
        let center = Int(virtualPosition.rounded())
        let lo = max(0, center - 2)
        let hi = min(safeCount - 1, center + 2)
        return lo...hi
    }

    var body: some View {
        VStack(spacing: 1) {
            ZStack {
                // Only build visible rows (±2 around centre).
                ForEach(Array(visibleRange), id: \.self) { rowIdx in
                    let delta = CGFloat(rowIdx) - virtualPosition
                    let absDelta = abs(delta)
                    let scale = max(0.45, 1.0 - absDelta * 0.45)
                    let opacity = max(0.0, 1.0 - absDelta * 0.65)
                    let tiltDeg = reduceMotion ? 0.0 : Double(max(-55, min(55, -delta * 42)))

                    Text(label(rowIdx))
                        .font(.system(size: numeralSize, weight: .black).width(.compressed).monospacedDigit())
                        .foregroundStyle(rowColor(absDelta: absDelta))
                        .lineLimit(1)
                        .minimumScaleFactor(0.45)
                        .allowsTightening(true)
                        .scaleEffect(scale)
                        .opacity(opacity)
                        .rotation3DEffect(.degrees(tiltDeg), axis: (x: 1, y: 0, z: 0), perspective: 0.6)
                        .offset(y: delta * pitch)
                        .padding(.horizontal, 9) // clear of the notches
                        .frame(maxWidth: .infinity)
                        .contentShape(Rectangle())
                        .onTapGesture {
                            onFocus()
                            if rowIdx < clampedIndex {
                                step(by: -1)
                            } else if rowIdx > clampedIndex {
                                step(by: 1)
                            }
                        }
                }

                // Combination-lock focus notches on left and right of the centre value.
                if isFocused && !isLuminanceReduced {
                    HStack {
                        Capsule()
                            .fill(GPTheme.lime)
                            .frame(width: 5, height: 2)
                        Spacer(minLength: 0)
                        Capsule()
                            .fill(GPTheme.lime)
                            .frame(width: 5, height: 2)
                    }
                    .padding(.horizontal, 2)
                    .allowsHitTesting(false)
                }
            }
            .frame(minHeight: 58, maxHeight: 96)
            .background {
                GeometryReader { geo in
                    Color.clear
                        .onAppear { pitch = Self.pitch(for: geo.size.height) }
                        .onChange(of: geo.size.height) { _, h in pitch = Self.pitch(for: h) }
                }
            }
            .frame(maxWidth: .infinity)
            .clipped()
            .mask(
                LinearGradient(
                    stops: [
                        .init(color: .clear, location: 0.0),
                        .init(color: .black, location: 0.24),
                        .init(color: .black, location: 0.76),
                        .init(color: .clear, location: 1.0)
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                )
            )
            .contentShape(Rectangle())
            // Together with the pager's sideways swipe: each keeps to its own direction.
            .simultaneousGesture(
                DragGesture(minimumDistance: 6)
                    .onChanged { value in
                        if dragAxis == .horizontal { return }
                        if dragAxis == .none {
                            let dx = abs(value.translation.width)
                            let dy = abs(value.translation.height)
                            if dx > dy * 1.15 && dx >= 6 {
                                dragAxis = .horizontal
                                return
                            }
                            if dy < 4 { return }
                            dragAxis = .vertical
                        }
                        if !isDragging {
                            isDragging = true
                            dragStartIndex = clampedIndex
                            lastStepIndex = clampedIndex
                            onFocus()
                        }
                        let rawTranslation = value.translation.height
                        dragOffset = rubberBanded(rawTranslation, startIndex: dragStartIndex)
                        let stepped = min(max(0, Int((CGFloat(dragStartIndex) - dragOffset / pitch).rounded())), safeCount - 1)
                        if stepped != lastStepIndex {
                            lastStepIndex = stepped
                            playThrottledClick()
                        }
                    }
                    .onEnded { value in
                        var wasVertical = (dragAxis == .vertical && isDragging)
                        // A very fast flick can end before any change was reported.
                        if dragAxis == .none, abs(value.translation.height) > abs(value.translation.width) * 1.15 {
                            wasVertical = true
                            dragStartIndex = clampedIndex
                            onFocus()
                        }
                        dragAxis = .none
                        guard wasVertical else { return }
                        // Where the finger let go, plus at most 4 more rows from the flick: weights need aim.
                        let dragged = -value.translation.height / pitch
                        let flick = max(-4, min(4, (-value.predictedEndTranslation.height / pitch - dragged) * 0.4))
                        let target = min(max(0, dragStartIndex + Int((dragged + flick).rounded())), safeCount - 1)
                        let commit = {
                            isDragging = false
                            dragOffset = 0
                            applySelection(target, fromUser: true)
                        }
                        if reduceMotion {
                            commit()
                        } else {
                            withAnimation(.interactiveSpring(response: 0.26, dampingFraction: 0.86)) {
                                commit()
                            }
                        }
                    }
            )
            .focusable()
            .focused($crownFocused)
            .focusEffectDisabled()
            .digitalCrownRotation(
                $crownValue,
                from: 0,
                through: Double(max(0, safeCount - 1)),
                by: 1,
                sensitivity: .medium,
                isContinuous: false,
                isHapticFeedbackEnabled: true
            )
            .onChange(of: crownValue) { _, newValue in
                guard isFocused, !syncingCrown, !isDragging else { return }
                let nextIdx = min(max(0, Int(newValue.rounded())), safeCount - 1)
                if nextIdx != clampedIndex {
                    applySelection(nextIdx, fromUser: true)
                }
            }

            if !unit.isEmpty {
                Text(unit)
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(isLuminanceReduced ? GPTheme.quiet.opacity(0.55) : GPTheme.quiet)
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .allowsTightening(true)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityValue(spokenValue)
        .accessibilityAdjustableAction { direction in
            onFocus()
            switch direction {
            case .increment: step(by: 1)
            case .decrement: step(by: -1)
            @unknown default: break
            }
        }
        .onAppear {
            syncCrown(to: clampedIndex)
            crownFocused = isFocused
        }
        .onChange(of: isFocused) { _, focusedNow in
            crownFocused = focusedNow
        }
        .onChange(of: index) { _, newIdx in
            guard !isDragging else { return }
            syncCrown(to: min(max(0, newIdx), safeCount - 1))
        }
        .onChange(of: count) { _, _ in
            guard !isDragging else { return }
            syncCrown(to: clampedIndex)
        }
    }

    private var spokenValue: String {
        if let accessibilityValue {
            return accessibilityValue(clampedIndex)
        }
        let val = label(clampedIndex)
        return unit.isEmpty ? val : "\(val) \(unit)"
    }

    private func rowColor(absDelta: CGFloat) -> Color {
        if absDelta < 0.35 {
            if isLuminanceReduced {
                return .white.opacity(0.6)
            }
            return isFocused ? GPTheme.lime : .white
        }
        return isLuminanceReduced ? .white.opacity(0.3) : .white
    }

    private func rubberBanded(_ raw: CGFloat, startIndex: Int) -> CGFloat {
        let minOffset = -CGFloat(safeCount - 1 - startIndex) * pitch
        let maxOffset = CGFloat(startIndex) * pitch
        if raw > maxOffset {
            return maxOffset + (raw - maxOffset) * 0.25
        }
        if raw < minOffset {
            return minOffset + (raw - minOffset) * 0.25
        }
        return raw
    }

    private func step(by delta: Int) {
        let target = min(max(0, clampedIndex + delta), safeCount - 1)
        guard target != clampedIndex else { return }
        if reduceMotion {
            applySelection(target, fromUser: true)
        } else {
            withAnimation(.interactiveSpring(response: 0.22, dampingFraction: 0.88)) {
                applySelection(target, fromUser: true)
            }
        }
        playThrottledClick()
    }

    private func applySelection(_ newIdx: Int, fromUser: Bool) {
        let clamped = min(max(0, newIdx), safeCount - 1)
        index = clamped
        syncCrown(to: clamped)
        if fromUser {
            onUserChange?(clamped)
        }
    }

    private func syncCrown(to target: Int) {
        syncingCrown = true
        crownValue = Double(target)
        Task { @MainActor in
            syncingCrown = false
        }
    }

    private func playThrottledClick() {
        let now = ProcessInfo.processInfo.systemUptime
        if now - lastHapticTime >= 0.04 {
            lastHapticTime = now
            WKInterfaceDevice.current().play(.click)
        }
    }
}
