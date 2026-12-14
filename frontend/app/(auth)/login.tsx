import { afterProfileLogin } from '../../src/utils/profileLink';
import { coffee } from '../../src/theme/coffee';
import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Platform, ScrollView, Modal, Linking } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as SecureStore from '../../src/utils/storage';
import axios from 'axios';
import { API_URL, refreshAccessToken, setStoredRefreshToken, setStoredToken } from '../../src/utils/session';
import { explainAuthError } from '../../src/utils/auth-errors';
import { deriveKeyPairFromSeed } from '../../src/utils/e2ee';

import NgopiBrand from '../../src/components/NgopiBrand';
import { useLanguage } from '../../src/utils/i18n';
import {
  authenticateWithPi,
  consumePiOAuthCallbackFromHash,
  detectPiBrowserAsync,
  isRunningInPiBrowser,
  startPiOAuthLogin,
} from '../../src/utils/piSdk';


export default function LoginScreen() {
  const { lang, toggleLang, t, syncWithProfile } = useLanguage();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [forgotVisible, setForgotVisible] = useState(false);
  const [forgotStep, setForgotStep] = useState<'request' | 'reset'>('request');
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [forgotOtpOrPin, setForgotOtpOrPin] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotInfo, setForgotInfo] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [hasRecoveryPin, setHasRecoveryPin] = useState(false);
  const [forgotWhatsappUrl, setForgotWhatsappUrl] = useState('');
  const [piLoading, setPiLoading] = useState(false);
  const [piInfoVisible, setPiInfoVisible] = useState(false);
  const [piLoginModalVisible, setPiLoginModalVisible] = useState<boolean>(() => isRunningInPiBrowser());
  const [piLinkCopied, setPiLinkCopied] = useState(false);
  const [isPiBrowser, setIsPiBrowser] = useState<boolean>(() => isRunningInPiBrowser());
  const params = useLocalSearchParams();

  const completePiAccessTokenLogin = async (accessToken: string) => {
    const response = await axios.post(
      `${API_URL}/auth/pi`,
      { accessToken },
      { withCredentials: true, headers: { 'x-skip-auth-refresh': 'true' } }
    );
    const { token, refresh_token: refreshToken, user } = response.data;
    await setStoredToken(token);
    await setStoredRefreshToken(refreshToken);

    let deviceKeys: { privateKey: string } = { privateKey: '' };
    try {
      deviceKeys = deriveKeyPairFromSeed(`ngopi:e2ee:v1:${user.username}:pi:${user.id}`);
    } catch {}

    if (Platform.OS === 'web') {
      localStorage.setItem('username', user.username);
      localStorage.setItem('userId', user.id);
      if (deviceKeys.privateKey) localStorage.setItem('private_key', deviceKeys.privateKey);
    } else {
      await SecureStore.setItemAsync('username', user.username);
      await SecureStore.setItemAsync('userId', user.id);
      if (deviceKeys.privateKey) await SecureStore.setItemAsync('private_key', deviceKeys.privateKey);
    }
    await afterProfileLogin();
  };

  useEffect(() => {
    let active = true;
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      setIsPiBrowser(false);
      setPiLoginModalVisible(false);
      return;
    }

    const oauthCallback = consumePiOAuthCallbackFromHash();
    if (oauthCallback.error) {
      setError(`Login Pi Network gagal: ${oauthCallback.error}`);
    } else if (oauthCallback.accessToken) {
      setPiLoading(true);
      setError('');
      completePiAccessTokenLogin(oauthCallback.accessToken)
        .catch((err: any) => {
          if (active) {
            setError(err?.response?.data?.error || err?.message || 'Login Pi Network gagal.');
          }
        })
        .finally(() => {
          if (active) setPiLoading(false);
        });
      return () => {
        active = false;
      };
    }

    detectPiBrowserAsync().then((detected) => {
      if (active) {
        setIsPiBrowser(detected);
        if (detected) setPiLoginModalVisible(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handlePiLogin = async () => {
    setPiLoading(true);
    setError('');
    try {
      const authRes = await authenticateWithPi();
      await completePiAccessTokenLogin(authRes.accessToken);
    } catch (err: any) {
      setError(err?.response?.data?.error || err?.message || 'Login Pi Network gagal.');
    } finally {
      setPiLoading(false);
    }
  };

  const handleRequestPasswordReset = async () => {
    if (!forgotIdentifier.trim()) {
      setForgotError('Masukkan Email @ngopi.top, Username, atau Nomor ID Ngopi Anda.');
      return;
    }
    setForgotLoading(true);
    setForgotError('');
    setForgotInfo('');
    try {
      const res = await axios.post(`${API_URL}/auth/forgot-password`, {
        identifier: forgotIdentifier.trim(),
      });
      setHasRecoveryPin(Boolean(res.data?.has_recovery_pin));
      setForgotWhatsappUrl(res.data?.whatsapp_support_url || '');
      setForgotInfo(
        res.data?.message ||
          'Permintaan pemulihan berhasil diproses.'
      );
      setForgotStep('reset');
    } catch (err: any) {
      setForgotError(err?.response?.data?.error || 'Gagal memproses permintaan lupa kata sandi.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleConfirmPasswordReset = async () => {
    if (!forgotOtpOrPin.trim() || forgotNewPassword.length < 8) {
      setForgotError('Masukkan Kode OTP / PIN Pemulihan dan kata sandi baru minimal 8 karakter.');
      return;
    }
    setForgotLoading(true);
    setForgotError('');
    try {
      const res = await axios.post(`${API_URL}/auth/reset-password`, {
        identifier: forgotIdentifier.trim(),
        new_password: forgotNewPassword,
        otp: forgotOtpOrPin.trim(),
        recovery_pin: forgotOtpOrPin.trim(),
      });
      setForgotVisible(false);
      setForgotStep('request');
      setForgotOtpOrPin('');
      setForgotNewPassword('');
      setError('');
      alert(res.data?.message || 'Kata sandi berhasil diperbarui! Silakan login.');
    } catch (err: any) {
      setForgotError(err?.response?.data?.error || 'Kode OTP atau PIN Pemulihan tidak valid.');
    } finally {
      setForgotLoading(false);
    }
  };

  useEffect(() => {
    const handleSSO = async () => {
      if (params.error) {
        const errorCode = String(params.error);
        setError(errorCode === 'sso_failed' ? 'Login BambooChain gagal. Silakan coba lagi atau gunakan username dan password.' : errorCode === 'session_expired' ? 'Sesi login 30 hari telah berakhir atau dicabut. Silakan login ulang.' : 'Login gagal. Silakan coba kembali.');
      }
      if (params.sso_token) {
        setLoading(true);
        if (Platform.OS === 'web') {
          await setStoredToken(String(params.sso_token));
          localStorage.setItem('username', String(params.sso_username || ''));
          localStorage.setItem('userId', String(params.sso_userid || ''));
        } else {
          await setStoredToken(String(params.sso_token));
          await SecureStore.setItemAsync('username', String(params.sso_username || ''));
          await SecureStore.setItemAsync('userId', String(params.sso_userid || ''));
        }
        await afterProfileLogin();
      } else if (params.sso === 'success') {
        setLoading(true);
        const token = await refreshAccessToken(true);
        if (!token) {
          setLoading(false);
          setError('SSO berhasil, tetapi sesi belum bisa dibuat. Silakan coba login ulang.');
          return;
        }
        if (Platform.OS === 'web') {
          localStorage.setItem('username', String(params.sso_username || ''));
          localStorage.setItem('userId', String(params.sso_userid || ''));
        } else {
          await SecureStore.setItemAsync('username', String(params.sso_username || ''));
          await SecureStore.setItemAsync('userId', String(params.sso_userid || ''));
        }
        await afterProfileLogin();
      }
    };
    handleSSO();
  }, [params]);

  const handleLogin = async () => {
    const trimmedInput = username.trim();
    if (!trimmedInput || !password) {
      setError('Username / nama akun dan password wajib diisi.');
      return;
    }
    if (trimmedInput.length < 2 || trimmedInput.length > 50) {
      setError('Username atau nama akun harus antara 2-50 karakter.');
      return;
    }
    if (password.length > 128) {
      setError(t('errors.invalidPasswordRegister'));
      return;
    }
    setLoading(true);
    setError('');

    try {
      const response = await axios.post(`${API_URL}/auth/login`, { username: trimmedInput, password, mfa_code: mfaCode || undefined }, { withCredentials: true, headers: { 'x-skip-auth-refresh': 'true' } });
      if (response.status === 202 || response.data?.requires_mfa) {
        setChallengeToken(response.data?.challenge_token || challengeToken);
        setError(t('errors.invalidMfa'));
        return;
      }
      const { token, refresh_token: refreshToken, user } = response.data;

      await setStoredToken(token);
      await setStoredRefreshToken(refreshToken);

      const canonicalUsername = (user?.username || trimmedInput).toLowerCase();
      const deviceKeys = deriveKeyPairFromSeed(`ngopi:e2ee:v1:${canonicalUsername}:${password}`);

      if (Platform.OS === 'web') {
        localStorage.setItem('temp_key', password);
        localStorage.setItem('username', canonicalUsername);
        localStorage.setItem('userId', user.id);
        localStorage.setItem('private_key', deviceKeys.privateKey);
      } else {
        await SecureStore.setItemAsync('temp_key', password);
        await SecureStore.setItemAsync('username', canonicalUsername);
        await SecureStore.setItemAsync('userId', user.id);
        await SecureStore.setItemAsync('private_key', deviceKeys.privateKey);
      }

      try {
        await axios.post(`${API_URL}/auth/profile`, { public_key: deviceKeys.publicKey }, {
          headers: { Authorization: `Bearer ${token}` }
        });
      } catch {}

      await syncWithProfile().catch(() => {});
      await afterProfileLogin();
    } catch (err: any) {
      setError(explainAuthError(err, 'login', lang));
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <View style={styles.card}>
        <TouchableOpacity
          onPress={toggleLang}
          style={{
            alignSelf: 'flex-end',
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 8,
            backgroundColor: '#261C15',
            borderWidth: 1,
            borderColor: '#4A3728',
            marginBottom: 8,
          }}
        >
          <Text style={{ color: '#D4AF37', fontSize: 11, fontWeight: '800' }}>
            {lang === 'id' ? 'ID | en' : 'EN | id'}
          </Text>
        </TouchableOpacity>
        <NgopiBrand />
        <View
          style={{
            backgroundColor: 'rgba(126, 34, 206, 0.14)',
            borderWidth: 1,
            borderColor: 'rgba(168, 85, 247, 0.45)',
            borderRadius: 10,
            padding: 10,
            marginBottom: 12,
          }}
        >
          <Text style={{ color: '#FDE047', fontSize: 11, fontWeight: '800', marginBottom: 4 }}>
            π {t('Siap untuk Pi Browser & Pi Mainnet', 'Ready for Pi Browser & Pi Mainnet')}
          </Text>
          <Text style={{ color: coffee.secondary, fontSize: 11, lineHeight: 16 }}>
            {t(
              '• Chat E2EE & Warung Kopi Sosial\n• Studio Penulis & Musik AI (Validasi AI Objektif)\n• Bayar Poin, Tip Penulis & Identitas Ngopi pakai Pi',
              '• E2EE Chat & Social Coffee Lounge\n• AI Writer Library & AI Mixtape Studio\n• Pay for Points, Author Tips & Ngopi Identity with Pi'
            )}
          </Text>
        </View>
        <Text style={styles.subtitle}>{t('Selamat datang kembali.', 'Welcome back.')}</Text>

        {error ? <Text style={styles.errorText} accessibilityRole="alert">{error}</Text> : null}

        {isPiBrowser ? (
          <TouchableOpacity
            style={[
              styles.button,
              {
                marginTop: 4,
                backgroundColor: '#3B1E54',
                borderWidth: 1,
                borderColor: '#A855F7',
              },
            ]}
            onPress={handlePiLogin}
            disabled={piLoading}
          >
            {piLoading ? (
              <ActivityIndicator color="#FDE047" />
            ) : (
              <Text style={[styles.buttonText, { color: '#FDE047' }]}>
                π {t('Masuk dengan Pi Network', 'Sign in with Pi Network')}
              </Text>
            )}
          </TouchableOpacity>
        ) : (
          <>
            <TextInput
              style={styles.input}
              placeholder={t(
                'Username, Nomor Ngopi (0 / 101+), atau Email @ngopi.top',
                'Username, Ngopi Number (0 / 101+), or @ngopi.top Email'
              )}
              placeholderTextColor={coffee.muted}
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
            />

            <View style={styles.passwordContainer}>
              <TextInput
                style={styles.passwordInput}
                placeholder={t('Kata Sandi', 'Password')}
                placeholderTextColor={coffee.muted}
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                autoComplete="off"
                textContentType="none"
              />
              <TouchableOpacity onPress={() => setShowPassword(!showPassword)} style={styles.eyeIcon}>
                <Text style={{ color: coffee.secondary }}>
                  {showPassword ? t('Sembunyikan', 'Hide') : t('Tampilkan', 'Show')}
                </Text>
              </TouchableOpacity>
            </View>

            {challengeToken ? (
              <TextInput
                style={styles.input}
                placeholder={t('Kode MFA 6 digit', '6-digit MFA Code')}
                placeholderTextColor={coffee.muted}
                value={mfaCode}
                onChangeText={setMfaCode}
                keyboardType="number-pad"
                maxLength={6}
              />
            ) : null}

            <TouchableOpacity
              onPress={() => {
                setForgotIdentifier(username.trim());
                setForgotStep('request');
                setForgotError('');
                setForgotInfo('');
                setForgotVisible(true);
              }}
            >
              <Text style={styles.forgotPasswordText}>{t('Lupa Kata Sandi?', 'Forgot Password?')}</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.button} onPress={handleLogin} disabled={loading}>
              {loading ? (
                <ActivityIndicator color={coffee.text} />
              ) : (
                <Text style={styles.buttonText}>{t('Masuk', 'Login')}</Text>
              )}
            </TouchableOpacity>

            {Platform.OS === 'web' && (
              <TouchableOpacity
                style={[
                  styles.button,
                  {
                    marginTop: 10,
                    backgroundColor: '#3B1E54',
                    borderWidth: 1,
                    borderColor: '#A855F7',
                  },
                ]}
                disabled={piLoading}
                onPress={async () => {
                  setPiLoading(true);
                  setError('');
                  try {
                    const detected = await detectPiBrowserAsync();
                    if (detected) {
                      setIsPiBrowser(true);
                      await handlePiLogin();
                      return;
                    }
                    startPiOAuthLogin();
                  } catch (err: any) {
                    setError(err?.message || 'Gagal memulai login Pi Network.');
                    setPiLoading(false);
                  }
                }}
              >
                {piLoading ? (
                  <ActivityIndicator color="#FDE047" />
                ) : (
                  <Text style={[styles.buttonText, { color: '#FDE047' }]}>
                    π {t('Masuk dengan Pi Network', 'Login with Pi')}
                  </Text>
                )}
              </TouchableOpacity>
            )}

            <View style={styles.footer}>
              <Text style={styles.footerText}>{t('Belum punya akun?', "Don't have an account?")}</Text>
              <TouchableOpacity onPress={() => router.push('/(auth)/register')}>
                <Text style={styles.linkText}> {t('Daftar', 'Sign Up')}</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12, marginTop: 18, paddingTop: 12, borderTopWidth: 1, borderTopColor: coffee.raised }}>
          <TouchableOpacity onPress={() => router.push('/privacy')}>
            <Text style={{ color: coffee.muted, fontSize: 12 }}>{t('Kebijakan Privasi', 'Privacy Policy')}</Text>
          </TouchableOpacity>
          <Text style={{ color: coffee.muted, fontSize: 12 }}>•</Text>
          <TouchableOpacity onPress={() => router.push('/terms')}>
            <Text style={{ color: coffee.muted, fontSize: 12 }}>{t('Syarat & Ketentuan', 'Terms & Conditions')}</Text>
          </TouchableOpacity>
        </View>

      </View>

      <Modal visible={forgotVisible} transparent animationType="fade" onRequestClose={() => setForgotVisible(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
          <View style={[styles.card, { maxWidth: 420, width: '100%' }]}>
            <Text style={{ color: '#D4AF37', fontSize: 18, fontWeight: '800', marginBottom: 6 }}>
              🔑 {t('Pemulihan Kata Sandi', 'Password Recovery')}
            </Text>
            <Text style={{ color: coffee.secondary, fontSize: 12, marginBottom: 14 }}>
              {t(
                'Pulihkan akun melalui Email luar (Gmail/Yahoo), Nomor WhatsApp terdaftar, Username, atau Nama Tampilan Anda.',
                'Recover your account via External Email (Gmail/Yahoo), registered WhatsApp number, Username, or Display Name.'
              )}
            </Text>

            {forgotError ? <Text style={[styles.errorText, { marginBottom: 10 }]}>{forgotError}</Text> : null}
            {forgotInfo ? (
              <Text style={{ color: '#22C55E', fontSize: 12, marginBottom: 10, backgroundColor: 'rgba(34,197,94,0.1)', padding: 8, borderRadius: 8 }}>
                {forgotInfo}
              </Text>
            ) : null}

            <TextInput
              style={styles.input}
              placeholder={t('Email Gmail / No. WhatsApp / Username / Nama', 'Gmail / WhatsApp / Username / Display Name')}
              placeholderTextColor={coffee.muted}
              value={forgotIdentifier}
              onChangeText={setForgotIdentifier}
              autoCapitalize="none"
              autoCorrect={false}
            />

            {forgotStep === 'reset' ? (
              <>
                <TextInput
                  style={styles.input}
                  placeholder={
                    hasRecoveryPin
                      ? t('PIN Pemulihan atau Kode OTP dari Gmail / WhatsApp', 'Recovery PIN or OTP from Gmail / WhatsApp')
                      : t('Kode OTP 6 digit dari Gmail / WhatsApp', '6-digit OTP from Gmail / WhatsApp')
                  }
                  placeholderTextColor={coffee.muted}
                  value={forgotOtpOrPin}
                  onChangeText={setForgotOtpOrPin}
                  autoCapitalize="none"
                />
                <TextInput
                  style={styles.input}
                  placeholder={t('Kata Sandi Baru (min. 8 karakter)', 'New Password (min. 8 chars)')}
                  placeholderTextColor={coffee.muted}
                  value={forgotNewPassword}
                  onChangeText={setForgotNewPassword}
                  secureTextEntry
                />
                {forgotWhatsappUrl ? (
                  <TouchableOpacity
                    onPress={() => Linking.openURL(forgotWhatsappUrl)}
                    style={{
                      backgroundColor: 'rgba(34, 197, 94, 0.14)',
                      borderWidth: 1,
                      borderColor: '#22C55E',
                      borderRadius: 10,
                      paddingVertical: 10,
                      alignItems: 'center',
                      marginBottom: 10,
                    }}
                  >
                    <Text style={{ color: '#4ADE80', fontWeight: '700', fontSize: 12 }}>
                      💬 {t('Hubungi Admin via WhatsApp untuk Reset Manual', 'Contact Admin via WhatsApp for Manual Reset')}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </>
            ) : null}

            <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
              <TouchableOpacity
                style={[styles.button, { flex: 1, backgroundColor: '#261C15', borderWidth: 1, borderColor: '#4A3728' }]}
                onPress={() => setForgotVisible(false)}
              >
                <Text style={[styles.buttonText, { color: coffee.secondary }]}>{t('Batal', 'Cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.button, { flex: 1.5 }]}
                onPress={forgotStep === 'request' ? handleRequestPasswordReset : handleConfirmPasswordReset}
                disabled={forgotLoading}
              >
                {forgotLoading ? (
                  <ActivityIndicator color={coffee.text} />
                ) : (
                  <Text style={styles.buttonText}>
                    {forgotStep === 'request' ? t('Kirim Kode / Cek', 'Send Code / Next') : t('Reset Sandi', 'Reset Password')}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal Login Langsung saat dibuka di Pi Browser */}
      <Modal
        visible={isPiBrowser && piLoginModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPiLoginModalVisible(false)}
      >
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.78)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
          <View style={[styles.card, { maxWidth: 420, width: '100%', borderWidth: 1.5, borderColor: '#A855F7' }]}>
            <Text style={{ color: '#FDE047', fontSize: 18, fontWeight: '800', marginBottom: 8, textAlign: 'center' }}>
              π {t('Masuk dengan Pi Network', 'Login with Pi Network')}
            </Text>
            <Text style={{ color: '#E2E8F0', fontSize: 13, lineHeight: 20, marginBottom: 16, textAlign: 'center' }}>
              {t(
                'Anda terdeteksi mengakses Ngopi melalui Pi Browser. Ketuk tombol di bawah untuk langsung masuk dengan akun Pi Anda.',
                'Pi Browser detected. Tap below to sign in directly with your Pi Network account.'
              )}
            </Text>
            <TouchableOpacity
              style={[
                styles.button,
                {
                  marginTop: 4,
                  backgroundColor: '#3B1E54',
                  borderWidth: 1,
                  borderColor: '#A855F7',
                },
              ]}
              onPress={handlePiLogin}
              disabled={piLoading}
            >
              {piLoading ? (
                <ActivityIndicator color="#FDE047" />
              ) : (
                <Text style={[styles.buttonText, { color: '#FDE047' }]}>
                  π {t('Masuk dengan Pi Network', 'Login with Pi Network')}
                </Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.button, { marginTop: 10, backgroundColor: '#261C15' }]}
              onPress={() => setPiLoginModalVisible(false)}
            >
              <Text style={styles.buttonText}>{t('Pakai Login Ngopi', 'Use Ngopi Login')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={piInfoVisible} transparent animationType="fade" onRequestClose={() => setPiInfoVisible(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
          <View style={[styles.card, { maxWidth: 420, width: '100%', borderWidth: 1, borderColor: '#7E22CE' }]}>
            <Text style={{ color: '#FDE047', fontSize: 17, fontWeight: '800', marginBottom: 8 }}>
              π {t('Autentikasi Pi Network', 'Pi Network Authentication')}
            </Text>
            <Text style={{ color: coffee.secondary, fontSize: 13, lineHeight: 19, marginBottom: 14 }}>
              {t(
                'Login dengan akun Pi Network memerlukan SDK resmi di dalam aplikasi Pi Browser. Saat ini Anda mengakses Ngopi dari browser biasa / aplikasi Android.\n\nAnda tetap dapat masuk atau mendaftar dengan akun Ngopi biasa di halaman ini, atau buka https://ngopi.top di Pi Browser untuk menggunakan fitur Pi.',
                'Signing in with Pi Network requires the official Pi SDK inside Pi Browser. You are currently using a standard browser or the Android app.\n\nYou can continue using normal Ngopi login/registration right here, or open https://ngopi.top in Pi Browser to use Pi features.'
              )}
            </Text>
            {piLinkCopied ? (
              <Text style={{ color: '#4ADE80', fontSize: 12, fontWeight: '700', marginBottom: 10 }}>
                ✓ {t('Tautan https://ngopi.top berhasil disalin!', 'Copied https://ngopi.top to clipboard!')}
              </Text>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={[styles.button, { flex: 1, backgroundColor: '#3B1E54', borderWidth: 1, borderColor: '#A855F7' }]}
                onPress={async () => {
                  try {
                    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
                      await navigator.clipboard.writeText('https://ngopi.top');
                    }
                    setPiLinkCopied(true);
                  } catch {
                    setPiLinkCopied(true);
                  }
                }}
              >
                <Text style={[styles.buttonText, { color: '#FDE047', fontSize: 12 }]}>
                  {t('Salin Link Pi Browser', 'Copy Pi Browser Link')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.button, { flex: 1 }]}
                onPress={() => setPiInfoVisible(false)}
              >
                <Text style={[styles.buttonText, { fontSize: 12 }]}>
                  {t('Pakai Login Ngopi', 'Use Ngopi Login')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    backgroundColor: coffee.background,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: coffee.surface,
    padding: 24,
    borderRadius: 20,
    shadowColor: coffee.shadow,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 10,
  },
  subtitle: {
    fontSize: 16,
    color: coffee.secondary,
    textAlign: 'center',
    marginBottom: 30,
  },
  input: {
    backgroundColor: coffee.background,
    color: coffee.text,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
    fontSize: 16,
    borderWidth: 1,
    borderColor: coffee.border,
  },
  passwordContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: coffee.background,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: coffee.border,
    marginBottom: 16,
    overflow: 'hidden',
  },
  passwordInput: {
    flex: 1,
    minWidth: 0,
    color: coffee.text,
    padding: 16,
    fontSize: 16,
  },
  eyeIcon: {
    paddingHorizontal: 12,
    paddingVertical: 14,
    flexShrink: 0,
  },
  forgotPasswordText: {
    color: coffee.secondary,
    textAlign: 'right',
    marginBottom: 16,
  },
  button: {
    backgroundColor: coffee.button,
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 10,
  },
  buttonText: {
    color: coffee.text,
    fontSize: 18,
    fontWeight: 'bold',
  },
  errorText: {
    color: coffee.danger,
    marginBottom: 16,
    textAlign: 'center',
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 24,
  },
  footerText: {
    color: coffee.secondary,
  },
  linkText: {
    color: coffee.accent,
    fontWeight: 'bold',
  }
});
