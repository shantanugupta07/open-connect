import SwiftUI

struct AuthView: View {
    @Environment(AppStore.self) private var store

    @State private var isRegister = false
    @State private var serverURL = APIClient.shared.serverURL
    @State private var identifier = ""
    @State private var username = ""
    @State private var displayName = ""
    @State private var email = ""
    @State private var password = ""
    @State private var errorMessage: String?
    @State private var isSubmitting = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 24) {
                    VStack(spacing: 10) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 20, style: .continuous)
                                .fill(Color.indigo.gradient)
                                .frame(width: 68, height: 68)
                                .shadow(color: .indigo.opacity(0.35), radius: 14, y: 6)
                            Image(systemName: "bubble.left.and.bubble.right.fill")
                                .font(.system(size: 30, weight: .semibold))
                                .foregroundStyle(.white)
                        }
                        Text("Open-Connect")
                            .font(.title.bold())
                        Text(isRegister ? "Create your account" : "Sign in to your workspace")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                    .padding(.top, 28)

                    VStack(spacing: 14) {
                        LabeledField(title: "Server URL") {
                            TextField("http://192.168.x.x:8120", text: $serverURL)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .keyboardType(.URL)
                        }

                        if isRegister {
                            LabeledField(title: "Username") {
                                TextField("jdoe", text: $username)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                            }
                            LabeledField(title: "Display Name") {
                                TextField("Jane Doe", text: $displayName)
                            }
                            LabeledField(title: "Email") {
                                TextField("jane@example.com", text: $email)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    .keyboardType(.emailAddress)
                            }
                        } else {
                            LabeledField(title: "Username or Email") {
                                TextField("username or email", text: $identifier)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                            }
                        }

                        LabeledField(title: "Password") {
                            SecureField("••••••••", text: $password)
                        }

                        if let errorMessage {
                            Text(errorMessage)
                                .font(.footnote)
                                .foregroundStyle(.red)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(10)
                                .background(Color.red.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
                        }

                        Button {
                            Task { await submit() }
                        } label: {
                            Group {
                                if isSubmitting {
                                    ProgressView().tint(.white)
                                } else {
                                    Text(isRegister ? "Create Account" : "Sign In")
                                        .font(.headline)
                                }
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 13)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.indigo)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .disabled(isSubmitting)
                        .padding(.top, 6)

                        Button {
                            Haptics.selection()
                            withAnimation(.snappy) {
                                errorMessage = nil
                                isRegister.toggle()
                            }
                        } label: {
                            Text(isRegister ? "Already have an account? Sign In" : "Don't have an account? Register")
                                .font(.subheadline.weight(.medium))
                        }
                        .padding(.top, 4)
                    }
                    .padding(18)
                    .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 20, style: .continuous))
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Color(.systemGroupedBackground))
        }
    }

    private func submit() async {
        errorMessage = nil
        isSubmitting = true
        defer { isSubmitting = false }

        APIClient.shared.serverURL = serverURL
        do {
            if isRegister {
                try await store.register(
                    username: username.trimmingCharacters(in: .whitespaces),
                    email: email.trimmingCharacters(in: .whitespaces),
                    displayName: displayName.trimmingCharacters(in: .whitespaces),
                    password: password
                )
            } else {
                try await store.login(
                    identifier: identifier.trimmingCharacters(in: .whitespaces),
                    password: password
                )
            }
            Haptics.success()
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

private struct LabeledField<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            content
                .padding(.horizontal, 12)
                .padding(.vertical, 11)
                .background(Color(.tertiarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }
}
