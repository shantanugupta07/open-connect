import SwiftUI

struct AvatarView: View {
    let name: String
    var size: CGFloat = 46
    var online: Bool? = nil
    var isChannel: Bool = false

    private static let palette: [Color] = [
        .indigo, .purple, .pink, .red, .orange, .mint, .cyan, .blue,
    ]

    private var color: Color {
        if isChannel { return Color(.secondarySystemFill) }
        var hash = 0
        for scalar in name.unicodeScalars {
            hash = (hash &* 31) &+ Int(scalar.value)
        }
        return Self.palette[abs(hash) % Self.palette.count]
    }

    private var initials: String {
        if isChannel { return "#" }
        let parts = name.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ")
        let letters = parts.prefix(2).compactMap { $0.first?.uppercased() }.joined()
        return letters.isEmpty ? "?" : letters
    }

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            Group {
                if isChannel {
                    RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                        .fill(color)
                } else {
                    Circle()
                        .fill(color.gradient)
                }
            }
            .frame(width: size, height: size)
            .overlay(
                Text(initials)
                    .font(.system(size: size * 0.38, weight: .bold, design: .rounded))
                    .foregroundStyle(isChannel ? Color.primary : Color.white)
            )

            if let online {
                Circle()
                    .fill(online ? Color.green : Color.secondary.opacity(0.6))
                    .frame(width: max(11, size * 0.26), height: max(11, size * 0.26))
                    .overlay(
                        Circle()
                            .stroke(Color(.systemBackground), lineWidth: 2)
                    )
                    .offset(x: 1, y: 1)
            }
        }
    }
}
