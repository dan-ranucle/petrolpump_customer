import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, KeyboardAvoidingView, Platform, Image, TouchableOpacity, ScrollView, StatusBar } from 'react-native';
import { useAuthStore } from '../../store/authStore';
import AppInput from '../../components/AppInput';
import AppButton from '../../components/AppButton';
import { theme } from '../../theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Phone, Hash, Smartphone } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';

const getFriendlyAuthError = (error: any, fallback: string): string => {
  const raw =
    error?.response?.data?.message ||
    error?.response?.data?.error ||
    error?.message ||
    (typeof error === 'string' ? error : '');
  const cleaned = String(raw || '')
    .replace(/\[Error:\s*|\]/g, '')
    .replace(/^Error:\s*/i, '')
    .trim();

  if (
    !cleaned ||
    /request otp api failed|session check api failed|login api failed|api request failed|network request failed|check server ip/i.test(cleaned)
  ) {
    return fallback;
  }
  return cleaned;
};

const RESEND_COOLDOWN_SECONDS = 30;

const LoginScreen = () => {
  const [mobile, setMobile] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [receivedOtp, setReceivedOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const { login, requestOtp, authNotice, clearAuthNotice } = useAuthStore();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();

  useEffect(() => {
    if (authNotice) {
      setErrorMessage(authNotice);
      clearAuthNotice();
    }
  }, [authNotice, clearAuthNotice]);

  useEffect(() => {
    if (resendCooldown <= 0) {
      return;
    }
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const submitOtpRequest = async (isResend: boolean) => {
    setErrorMessage('');
    setInfoMessage('');
    if (!mobile || mobile.length !== 10) {
      setErrorMessage('Please enter a valid 10-digit mobile number');
      return;
    }

    if (isResend) {
      setResending(true);
    } else {
      setLoading(true);
    }

    try {
      const res = await requestOtp(mobile);
      const rawOtp =
        res?.data?.otp ??
        res?.data?.mockOtpForTesting ??
        res?.data?.devOtp ??
        res?.otp ??
        res?.mockOtpForTesting ??
        res?.devOtp ??
        res?.data?.data?.otp ??
        '';
      const formattedOtp = rawOtp ? String(rawOtp).replace(/[^0-9]/g, '') : '';
      setReceivedOtp(formattedOtp);
      setOtpSent(true);
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      if (isResend) {
        setInfoMessage('A new OTP has been sent to your mobile number.');
      }
    } catch (error: any) {
      setErrorMessage(
        getFriendlyAuthError(
          error,
          isResend ? 'Unable to resend OTP. Please try again.' : 'Unable to send OTP. Please try again.',
        ),
      );
    } finally {
      if (isResend) {
        setResending(false);
      } else {
        setLoading(false);
      }
    }
  };

  const handleSendOtp = () => submitOtpRequest(false);

  const handleResendOtp = () => {
    if (resendCooldown > 0 || loading || resending) {
      return;
    }
    submitOtpRequest(true);
  };

  const handleLogin = async (override?: string, isPending: boolean = false) => {
    setErrorMessage('');
    setInfoMessage('');
    if (isPending) {
      navigation.navigate('PendingApproval');
      return;
    }

    if (!otp && !override) {
      setErrorMessage('Please enter OTP');
      return;
    }

    setLoading(true);
    try {
      const loggedIn = await login(mobile, override || otp);
      if (!loggedIn) {
        setErrorMessage('Unable to verify OTP. Please try again.');
      }
    } catch (error: any) {
      setErrorMessage(getFriendlyAuthError(error, 'An error occurred during login. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar barStyle="light-content" backgroundColor={theme.colors.primary} translucent={false} />
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[
          styles.contentContainer,
          {
            paddingTop: insets.top + theme.spacing.lg,
            paddingBottom: insets.bottom + theme.spacing.lg,
            paddingLeft: insets.left + theme.spacing.lg,
            paddingRight: insets.right + theme.spacing.lg,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.topSection}>
          <View style={styles.logoContainer}>
            <Image
              source={require('../../../assets/images/logo.png')}
              style={styles.logoImage}
              resizeMode="cover"
            />
          </View>
          <Text style={styles.title}>Vardan FuelPerks</Text>
          <Text style={styles.subtitle}>
            Sign in to generate QR codes &{'\n'}get discount
          </Text>
        </View>

        <View style={styles.cardContainer}>
          {!!errorMessage && (
            <Text style={styles.errorText}>{errorMessage}</Text>
          )}
          {!!infoMessage && (
            <Text style={styles.infoText}>{infoMessage}</Text>
          )}

          {!otpSent ? (
            <AppInput
              label="Mobile Number *"
              placeholder="Enter 10-digit mobile number"
              value={mobile}
              onChangeText={(text) => {
                setErrorMessage('');
                setInfoMessage('');
                setMobile(text.replace(/[^0-9]/g, ''));
              }}
              maxLength={10}
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              importantForAutofill="yes"
              leftIcon={<Phone color={theme.colors.textLight} size={20} />}
            />
          ) : (
            <View>
              {receivedOtp ? (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    setOtp(receivedOtp);
                    setErrorMessage('');
                  }}
                  style={styles.otpBanner}
                >
                  <View style={styles.otpBannerIcon}>
                    <Smartphone size={18} color="#C25E00" />
                  </View>
                  <View style={styles.otpBannerTexts}>
                    <Text style={styles.otpBannerLabel}>
                      OTP SENT TO {mobile}
                    </Text>
                    <Text style={styles.otpBannerCode}>
                      {receivedOtp}
                    </Text>
                  </View>
                  <View style={styles.otpTapPill}>
                    <Text style={styles.otpTapPillText}>Tap to Fill</Text>
                  </View>
                </TouchableOpacity>
              ) : null}

              <AppInput
                label="Enter OTP *"
                placeholder="Enter OTP"
                value={otp}
                onChangeText={(text) => {
                  setErrorMessage('');
                  setInfoMessage('');
                  setOtp(text.replace(/[^0-9]/g, ''));
                }}
                maxLength={6}
                keyboardType="number-pad"
                autoComplete="sms-otp"
                textContentType="oneTimeCode"
                importantForAutofill="yes"
                autoFocus
                leftIcon={<Hash color={theme.colors.textLight} size={20} />}
              />
              <View style={styles.changeNumberContainer}>
                <Text
                  style={styles.changeNumberText}
                  onPress={() => {
                    setOtpSent(false);
                    setOtp('');
                    setReceivedOtp('');
                    setResendCooldown(0);
                    setErrorMessage('');
                    setInfoMessage('');
                  }}
                >
                  Change Mobile Number ({mobile})
                </Text>
              </View>
            </View>
          )}

          {!otpSent ? (
            <AppButton
              title="SEND OTP"
              onPress={handleSendOtp}
              loading={loading}
              style={styles.button}
            />
          ) : (
            <>
              <AppButton
                title="VERIFY & LOGIN"
                onPress={() => handleLogin()}
                loading={loading}
                style={styles.button}
              />
              <View style={styles.resendContainer}>
                <Text style={styles.resendPromptText}>
                  Didn&apos;t receive OTP?{' '}
                </Text>
                {resendCooldown > 0 ? (
                  <Text style={styles.resendTimerText}>
                    Resend in {resendCooldown}s
                  </Text>
                ) : (
                  <TouchableOpacity
                    onPress={handleResendOtp}
                    disabled={resending || loading}
                  >
                    <Text style={styles.resendLinkText}>
                      {resending ? 'Sending...' : 'Resend OTP'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </>
          )}


          <View style={[styles.registerContainer, { marginTop: 24 }]}>
            <Text style={[styles.registerText, { color: theme.colors.text }]}>
              New customer?{' '}
              <Text
                style={styles.registerLink}
                onPress={() => navigation.navigate('Register')}
              >
                Register Account
              </Text>
            </Text>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.primary,
  },
  scrollView: {
    flex: 1,
  },
  contentContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  topSection: {
    alignItems: 'center',
    marginBottom: theme.spacing.xl,
    marginTop: theme.spacing.xl,
  },
  logoContainer: {
    width: 84,
    height: 84,
    borderRadius: 22,
    backgroundColor: '#09172A',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
    marginBottom: 20,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  logoImage: {
    width: '100%',
    height: '100%',
  },
  title: {
    ...theme.typography.h1,
    color: theme.colors.surface,
    marginBottom: 10,
    fontSize: 26,
  },
  subtitle: {
    ...theme.typography.body,
    color: theme.colors.surface,
    opacity: 0.8,
    textAlign: 'center',
    lineHeight: 22,
  },
  cardContainer: {
    backgroundColor: theme.colors.surface,
    borderRadius: 24,
    padding: theme.spacing.xl,
    width: '100%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 10,
  },
  errorText: {
    color: '#EF4444', // Red 500
    fontSize: 14,
    marginBottom: 16,
    textAlign: 'center',
    fontWeight: '500',
  },
  infoText: {
    color: '#10B981', // Emerald 500
    fontSize: 14,
    marginBottom: 16,
    textAlign: 'center',
    fontWeight: '500',
  },
  otpBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF7ED',
    borderWidth: 1.5,
    borderColor: '#F5841F',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  otpBannerIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  otpBannerTexts: {
    flex: 1,
  },
  otpBannerLabel: {
    color: '#C25E00',
    fontWeight: '700',
    fontSize: 11,
  },
  otpBannerCode: {
    color: '#09172A',
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 3,
    marginTop: 1,
  },
  otpTapPill: {
    backgroundColor: '#F5841F',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
  },
  otpTapPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  forgotPasswordContainer: {
    alignItems: 'flex-end',
    marginTop: 8,
    marginBottom: 20,
  },
  forgotPasswordText: {
    ...theme.typography.bodySmall,
    color: theme.colors.text,
  },
  changeNumberContainer: {
    alignItems: 'flex-end',
    marginTop: -8,
    marginBottom: 8,
  },
  changeNumberText: {
    ...theme.typography.bodySmall,
    color: theme.colors.secondary,
    fontWeight: 'bold',
  },
  button: {
    marginTop: 16,
    marginBottom: theme.spacing.md,
  },
  resendContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: theme.spacing.md,
  },
  resendPromptText: {
    ...theme.typography.bodySmall,
    color: theme.colors.textLight,
  },
  resendTimerText: {
    ...theme.typography.bodySmall,
    color: theme.colors.textLight,
    fontWeight: '600',
  },
  resendLinkText: {
    ...theme.typography.bodySmall,
    color: theme.colors.secondary,
    fontWeight: 'bold',
  },

  registerContainer: {
    alignItems: 'center',
    marginTop: theme.spacing.xl,
  },
  registerText: {
    ...theme.typography.body,
    color: theme.colors.surface,
    opacity: 0.9,
  },
  registerLink: {
    color: theme.colors.secondary,
    fontWeight: 'bold',
  },
});

export default LoginScreen;
