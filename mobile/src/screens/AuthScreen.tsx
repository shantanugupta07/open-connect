import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, getSavedServerUrl, loadSavedServerUrl, setSavedServerUrl } from '../api/client';
import { useChatStore } from '../store/useChatStore';

export function AuthScreen() {
  const login = useChatStore((s) => s.login);
  const register = useChatStore((s) => s.register);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [serverUrl, setServerUrl] = useState(getSavedServerUrl());
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    void loadSavedServerUrl().then(setServerUrl);
  }, []);

  const handleSubmit = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await setSavedServerUrl(serverUrl);
      if (mode === 'login') {
        if (!identifier.trim() || !password) {
          throw new Error('Please enter your username/email and password.');
        }
        await login(identifier.trim(), password);
      } else {
        if (!username.trim() || !email.trim() || !displayName.trim() || !password) {
          throw new Error('Please fill in all fields.');
        }
        await register({
          username: username.trim(),
          email: email.trim(),
          displayName: displayName.trim(),
          password,
        });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Could not connect to server. Check your Server URL.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.brandBox}>
            <View style={styles.logoBadge}>
              <Text style={styles.logoText}>OC</Text>
            </View>
            <Text style={styles.title}>Open-Connect</Text>
            <Text style={styles.subtitle}>
              {mode === 'login' ? 'Sign in to your workspace' : 'Create your account'}
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.label}>Server URL</Text>
            <TextInput
              style={styles.input}
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="http://127.0.0.1:8120"
              placeholderTextColor="#71717A"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            <Text style={styles.hint}>
              Use http://127.0.0.1:8120 on iOS Simulator, or your Mac LAN IP on a physical iPhone.
            </Text>

            {mode === 'login' ? (
              <>
                <Text style={styles.label}>Username or Email</Text>
                <TextInput
                  style={styles.input}
                  value={identifier}
                  onChangeText={setIdentifier}
                  placeholder="username or email"
                  placeholderTextColor="#71717A"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </>
            ) : (
              <>
                <Text style={styles.label}>Username</Text>
                <TextInput
                  style={styles.input}
                  value={username}
                  onChangeText={setUsername}
                  placeholder="jdoe"
                  placeholderTextColor="#71717A"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Text style={styles.label}>Display Name</Text>
                <TextInput
                  style={styles.input}
                  value={displayName}
                  onChangeText={setDisplayName}
                  placeholder="Jane Doe"
                  placeholderTextColor="#71717A"
                />
                <Text style={styles.label}>Email</Text>
                <TextInput
                  style={styles.input}
                  value={email}
                  onChangeText={setEmail}
                  placeholder="jane@example.com"
                  placeholderTextColor="#71717A"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                />
              </>
            )}

            <Text style={styles.label}>Password</Text>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="••••••••"
              placeholderTextColor="#71717A"
              secureTextEntry
            />

            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            <Pressable
              style={[styles.button, submitting && styles.buttonDisabled]}
              onPress={handleSubmit}
              disabled={submitting}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.buttonText}>
                  {mode === 'login' ? 'Sign In' : 'Create Account'}
                </Text>
              )}
            </Pressable>

            <Pressable
              style={styles.switchBtn}
              onPress={() => {
                setError(null);
                setMode(mode === 'login' ? 'register' : 'login');
              }}
            >
              <Text style={styles.switchText}>
                {mode === 'login'
                  ? "Don't have an account? Register"
                  : 'Already have an account? Sign In'}
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#16171C' },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  brandBox: { alignItems: 'center', marginBottom: 24 },
  logoBadge: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: '#6366F1',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  logoText: { color: '#FFFFFF', fontSize: 22, fontWeight: '800' },
  title: { color: '#F4F4F5', fontSize: 24, fontWeight: '700' },
  subtitle: { color: '#A1A1AA', fontSize: 14, marginTop: 4 },
  card: {
    backgroundColor: '#1E2028',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#2E313D',
  },
  label: { color: '#D4D4D8', fontSize: 13, fontWeight: '600', marginTop: 12, marginBottom: 6 },
  hint: { color: '#71717A', fontSize: 11, marginTop: 4 },
  input: {
    backgroundColor: '#14151A',
    borderWidth: 1,
    borderColor: '#2E313D',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: '#F4F4F5',
    fontSize: 15,
  },
  errorText: {
    color: '#F87171',
    fontSize: 13,
    marginTop: 12,
    backgroundColor: 'rgba(239,68,68,0.12)',
    padding: 10,
    borderRadius: 8,
  },
  button: {
    backgroundColor: '#6366F1',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 18,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  switchBtn: { alignItems: 'center', marginTop: 16 },
  switchText: { color: '#818CF8', fontSize: 13, fontWeight: '600' },
});
