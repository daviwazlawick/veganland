import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  TextInput, KeyboardAvoidingView, Platform, ScrollView,
  Clipboard,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { LANGUAGES, t } from '../i18n';
import { Colors } from '../constants/colors';
import { BrandFonts } from '../brand';
import Brand from '../brand';
import { BrandName, BrandLogo } from '../components/ui';
import { apiResendConfirmationByEmail } from '../services/apiService';
import { useReferral } from '../context/ReferralContext';
import { HIDE_REFERRAL } from '../constants/features';
import SocialAuthButtons from '../components/SocialAuthButtons';

const isNovaQI = Brand.id === 'novaqi';

const DISCLAIMER_VERSION = '1.0';

const DISCLAIMER_BLOCKS = [
  { icon: 'ban-outline',                key: 'block1' },
  { icon: 'close-circle-outline',       key: 'block2' },
  { icon: 'hardware-chip-outline',      key: 'block3' },
  { icon: 'information-circle-outline', key: 'block4' },
];

export default function RegisterScreen({ navigation }) {
  const { register } = useAuth();
  const { language, setLanguage, acceptDisclaimer } = useApp();
  const { pendingCode, clearPendingCode, isValidShape, scanClipboard, readClipboardNow } = useReferral();
  const [step, setStep] = useState(1);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [referralCode, setReferralCode] = useState(pendingCode || '');

  // Always re-read the clipboard directly on mount, bypassing the dismissed
  // cache in ReferralContext. If the user copied the code (from the landing
  // page or manually) it goes straight into the field regardless of history.
  useEffect(() => {
    (async () => {
      try {
        const raw = await Clipboard.getString();
        if (!raw) return;
        const trimmed = String(raw).trim().toUpperCase();
        if (isValidShape(trimmed) && !referralCode) setReferralCode(trimmed);
      } catch {}
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Also react to context updates (cold-boot scanClipboard resolving late).
  useEffect(() => {
    if (pendingCode && !referralCode) setReferralCode(pendingCode);
  }, [pendingCode]);
  const [loading, setLoading] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [disclaimerAccepted, setDisclaimerAccepted] = useState(false);
  const [confirmationEmail, setConfirmationEmail] = useState(null);
  const [resending, setResending] = useState(false);
  const [resendDone, setResendDone] = useState(false);
  const [error, setError] = useState('');
  const languageIndex = LANGUAGES.findIndex(item => item.code === language);
  const currentLanguage = LANGUAGES[languageIndex] || LANGUAGES[0];
  const nextLanguage = LANGUAGES[(languageIndex + 1) % LANGUAGES.length] || LANGUAGES[0];

  const legalBase = `https://${Brand.domain}/legal`;

  function handleNext() {
    setError('');
    if (!email.trim() || !password) { setError(t(language, 'auth.fill_all')); return; }
    if (password.length < 6) { setError(t(language, 'auth.password_min')); return; }
    if (password !== confirm) { setError(t(language, 'auth.passwords_mismatch')); return; }
    if (!termsAccepted) { setError(t(language, 'auth.terms_required')); return; }
    setStep(2);
  }

  async function handleRegister() {
    if (!disclaimerAccepted) { setError(t(language, 'auth.disclaimer_required')); return; }
    setError('');
    setLoading(true);
    try {
      const codeToSend = referralCode && isValidShape(referralCode) ? referralCode.toUpperCase() : null;
      await register(email.trim(), password, DISCLAIMER_VERSION, codeToSend);
      // Disclaimer was accepted + persisted inside Step 2 (same checkbox
      // the server received as disclaimer_version). Mark it locally so
      // AppNavigator skips DisclaimerScreen on first boot after signup.
      await acceptDisclaimer();
      if (codeToSend) await clearPendingCode();
    } catch (e) {
      if (e.code === 'EMAIL_CONFIRMATION_REQUIRED') {
        setConfirmationEmail(e.email);
      } else {
        const msg = e.message || '';
        if (msg.toLowerCase().includes('already')) {
          setError(t(language, 'auth.email_already_used'));
        } else {
          setError(msg || t(language, 'auth.register_failed'));
        }
        setStep(1);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    setResending(true);
    try {
      await apiResendConfirmationByEmail(confirmationEmail);
      setResendDone(true);
      setTimeout(() => setResendDone(false), 3000);
    } catch {
      setResendDone(true);
      setTimeout(() => setResendDone(false), 3000);
    } finally {
      setResending(false);
    }
  }

  if (confirmationEmail) {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView
          contentContainerStyle={[styles.scroll, { justifyContent: 'center', gap: 28 }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.hero}>
            <View style={[styles.logoCircle, { backgroundColor: Colors.primaryBg }]}>
              <Ionicons name="mail-outline" size={48} color={Colors.primary} />
            </View>
            <Text style={styles.checkTitle}>{t(language, 'auth.check_email_title')}</Text>
            <Text style={styles.checkSubtitle}>
              {t(language, 'auth.check_email_body', { email: confirmationEmail })}
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.btn, resending && styles.btnDisabled]}
            onPress={handleResend}
            activeOpacity={0.9}
            disabled={resending}
          >
            <Text style={styles.btnText}>
              {resendDone ? t(language, 'auth.resend_done') : resending ? '...' : t(language, 'auth.resend_confirmation')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.footer} onPress={() => navigation.navigate('Login')}>
            <Text style={styles.footerLink}>{t(language, 'auth.back_to_login')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ── Step 2: Disclaimer ──────────────────────────────────────────────────
  if (step === 2) {
    return (
      <SafeAreaView style={styles.container}>
        <ScrollView
          contentContainerStyle={[styles.scroll, { justifyContent: 'flex-start' }]}
          showsVerticalScrollIndicator={false}
        >
          <TouchableOpacity style={styles.backBtn} onPress={() => setStep(1)}>
            <Text style={styles.backBtnText}>← {t(language, 'auth.back')}</Text>
          </TouchableOpacity>

          <View style={styles.disclaimerTopWrap}>
            <View style={styles.disclaimerIconCircle}>
              <Ionicons name="warning-outline" size={32} color="#dc2626" style={styles.disclaimerTopIcon} />
            </View>
            <Text style={styles.disclaimerPageTitle}>{t(language, 'disclaimer.title')}</Text>
            <Text style={styles.disclaimerPageSubtitle}>{t(language, 'disclaimer.subtitle')}</Text>
          </View>

          <View style={styles.disclaimerBlocks}>
            {DISCLAIMER_BLOCKS.map(({ icon, key }) => (
              <View key={key} style={styles.disclaimerBlock}>
                <Ionicons name={icon} size={20} color={Colors.navy} style={styles.disclaimerBlockIcon} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.disclaimerBlockTitle}>{t(language, `disclaimer.${key}_title`)}</Text>
                  <Text style={styles.disclaimerBlockBody}>{t(language, `disclaimer.${key}_body`)}</Text>
                </View>
              </View>
            ))}
          </View>

          <TouchableOpacity
            style={styles.checkRow}
            onPress={() => setDisclaimerAccepted(v => !v)}
            activeOpacity={0.7}
          >
            <View style={[styles.checkboxLarge, disclaimerAccepted && styles.checkboxLargeChecked]}>
              {disclaimerAccepted && <Ionicons name="checkmark" size={15} color={Colors.white} />}
            </View>
            <Text style={styles.checkRowLabel}>{t(language, 'disclaimer.checkbox')}</Text>
          </TouchableOpacity>

          {!!error && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorBannerText}><Ionicons name="warning-outline" size={13} color="#dc2626" /> {error}</Text>
            </View>
          )}

          <TouchableOpacity
            style={[styles.btn, !isNovaQI && styles.btnSkeuo, loading && styles.btnDisabled]}
            onPress={handleRegister}
            activeOpacity={0.9}
            disabled={loading}
          >
            <Text style={styles.btnText}>
              {loading ? '...' : t(language, 'disclaimer.accept_register')}
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // ── Step 1: Form ────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <TouchableOpacity style={styles.langBtn} onPress={() => setLanguage(nextLanguage.code)}>
            <Text style={styles.langText}>{currentLanguage.flag}</Text>
          </TouchableOpacity>

          <View style={styles.hero}>
            <BrandLogo size={68} />
            <BrandName
              style={styles.appName}
              prefixColor={Colors.navy}
              suffixColor={Colors.primary}
            />
            <Text style={styles.subtitle}>{t(language, 'auth.register_subtitle')}</Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t(language, 'auth.register_title')}</Text>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Email</Text>
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder={t(language, 'auth.email_placeholder')}
                placeholderTextColor={Colors.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>{t(language, 'auth.password')}</Text>
              <TextInput
                style={styles.input}
                value={password}
                onChangeText={setPassword}
                placeholder={t(language, 'auth.min_password_placeholder')}
                placeholderTextColor={Colors.textMuted}
                secureTextEntry
              />
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>{t(language, 'auth.confirm_password')}</Text>
              <TextInput
                style={styles.input}
                value={confirm}
                onChangeText={setConfirm}
                placeholder={t(language, 'auth.confirm_password_placeholder')}
                placeholderTextColor={Colors.textMuted}
                secureTextEntry
              />
            </View>

            {!HIDE_REFERRAL && (
              <View style={styles.field}>
                <Text style={styles.fieldLabel}><Ionicons name="gift-outline" size={14} color={Colors.textMuted} /> {t(language, 'referral.register_field_label')}</Text>
                <TextInput
                  style={styles.input}
                  value={referralCode}
                  onChangeText={text => setReferralCode(text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                  placeholder="ABCD23"
                  placeholderTextColor={Colors.textMuted}
                  autoCapitalize="characters"
                  maxLength={6}
                />
                <Text style={[styles.fieldLabel, { marginTop: 4, fontSize: 11, color: Colors.textMuted, fontWeight: '400' }]}>
                  {t(language, 'referral.register_field_hint')}
                </Text>
              </View>
            )}

            <TouchableOpacity
              style={styles.termsRow}
              onPress={() => setTermsAccepted(v => !v)}
              activeOpacity={0.7}
            >
              <View style={[styles.checkbox, termsAccepted && styles.checkboxChecked]}>
                {termsAccepted && <Ionicons name="checkmark" size={13} color={Colors.white} />}
              </View>
              <Text style={styles.termsText}>
                <Text>{t(language, 'auth.terms_agree_prefix')}</Text>
                <Text style={styles.termsLink} onPress={() => WebBrowser.openBrowserAsync(`${legalBase}/terms`)}>
                  {t(language, 'auth.terms_link')}
                </Text>
                <Text>{t(language, 'auth.terms_agree_middle')}</Text>
                <Text style={styles.termsLink} onPress={() => WebBrowser.openBrowserAsync(`${legalBase}/privacy`)}>
                  {t(language, 'auth.privacy_link')}
                </Text>
              </Text>
            </TouchableOpacity>

            {!!error && (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}><Ionicons name="warning-outline" size={13} color="#dc2626" /> {error}</Text>
              </View>
            )}

            <TouchableOpacity
              style={[styles.btn, !isNovaQI && styles.btnSkeuo, loading && styles.btnDisabled]}
              onPress={handleNext}
              activeOpacity={0.9}
              disabled={loading}
            >
              <Text style={styles.btnText}>{t(language, 'auth.next_step')} →</Text>
            </TouchableOpacity>

            <SocialAuthButtons
              disclaimerVersion={DISCLAIMER_VERSION}
              referralCode={referralCode && referralCode.length === 6 ? referralCode : null}
              onError={(msg) => setError(msg)}
              onSuccess={() => {
                acceptDisclaimer().catch(() => {});
                if (referralCode && referralCode.length === 6) clearPendingCode();
              }}
            />
            <Text style={styles.socialTermsHint}>{t(language, 'auth.social_terms_hint')}</Text>
          </View>

          <View style={styles.footer}>
            <Text style={styles.footerText}>{t(language, 'auth.already_have_account')}</Text>
            <TouchableOpacity onPress={() => navigation.navigate('Login')}>
              <Text style={styles.footerLink}>{t(language, 'auth.sign_in')}</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.background },
  scroll: { flexGrow: 1, padding: 24, paddingTop: 4, justifyContent: 'flex-start' },
  langBtn: {
    alignSelf: 'flex-end',
    backgroundColor: Colors.card,
    borderRadius: 999, borderWidth: 1, borderColor: Colors.border,
    paddingHorizontal: 12, paddingVertical: 7,
    marginBottom: 5,
  },
  langText: { color: Colors.textLight, fontSize: 13, fontWeight: '800' },
  hero: { alignItems: 'center', gap: 6, paddingTop: 0, paddingBottom: 4, marginBottom: 18 },
  appName: {
    fontSize: 32, fontWeight: '800',
    fontFamily: BrandFonts.heading || undefined,
    letterSpacing: -1,
  },
  subtitle: { fontSize: 14, color: Colors.textMuted, fontWeight: '500', textAlign: 'center', lineHeight: 21 },
  checkTitle: {
    fontSize: 28, fontWeight: '800', color: Colors.text, textAlign: 'center',
    fontFamily: BrandFonts.heading || undefined,
  },
  checkSubtitle: { fontSize: 15, color: Colors.textLight, textAlign: 'center', lineHeight: 22, fontWeight: '500' },
  card: {
    backgroundColor: Colors.card,
    borderRadius: 28, padding: 26,
    borderWidth: 1, borderColor: Colors.border,
    gap: 16,
    shadowColor: Colors.navy,
    shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.08,
    shadowRadius: 30,
    elevation: 10,
  },
  cardTitle: {
    fontSize: 20, fontWeight: '700', color: Colors.text, textAlign: 'center',
    fontFamily: BrandFonts.headingMed || undefined,
  },
  field: { gap: 6 },
  fieldLabel: { fontSize: 13, fontWeight: '800', color: Colors.textLight, letterSpacing: 0.3 },
  input: {
    backgroundColor: Colors.backgroundSecondary,
    borderRadius: 14, borderWidth: 1, borderColor: Colors.border,
    paddingHorizontal: 16, paddingVertical: 14,
    fontSize: 16, color: Colors.text, fontWeight: '600',
  },
  btn: {
    backgroundColor: Colors.primary,
    borderRadius: 16, paddingVertical: 18, alignItems: 'center',
    shadowColor: Colors.primary,
    shadowOpacity: 0.28,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  btnSkeuo: { borderBottomWidth: 4, borderBottomColor: Colors.primaryDark },
  btnDisabled: { opacity: 0.4 },
  btnText: {
    color: Colors.white, fontSize: 17, fontWeight: '900',
    fontFamily: BrandFonts.heading || undefined,
  },
  termsRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  checkbox: {
    width: 22, height: 22, borderRadius: 6,
    borderWidth: 2, borderColor: Colors.border,
    backgroundColor: Colors.backgroundSecondary,
    alignItems: 'center', justifyContent: 'center',
    marginTop: 1, flexShrink: 0,
  },
  checkboxChecked: { borderColor: Colors.primary, backgroundColor: Colors.primary },
  checkmark: { color: Colors.white, fontSize: 13, fontWeight: '900', lineHeight: 16 },
  termsText: { flex: 1, fontSize: 13, color: Colors.textMuted, lineHeight: 20, fontWeight: '500' },
  termsLink: { color: Colors.primary, fontWeight: '700', textDecorationLine: 'underline' },
  errorBanner: {
    backgroundColor: Colors.dangerLight,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: Colors.danger + '55',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  errorBannerText: {
    color: Colors.dangerDark,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  footer: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4, marginTop: 16 },
  footerText: { fontSize: 14, color: Colors.textMuted, fontWeight: '500' },
  footerLink: { fontSize: 14, color: Colors.primary, fontWeight: '800' },
  socialTermsHint: {
    fontSize: 10, color: Colors.textMuted, textAlign: 'center',
    marginTop: 4, paddingHorizontal: 12, lineHeight: 14,
  },
  // Step 2 — disclaimer
  backBtn: { alignSelf: 'flex-start', paddingVertical: 4, paddingHorizontal: 2, marginBottom: 4 },
  backBtnText: { fontSize: 14, color: Colors.primary, fontWeight: '700' },
  disclaimerTopWrap: { alignItems: 'center', gap: 10, paddingVertical: 8 },
  disclaimerIconCircle: {
    width: 72, height: 72, borderRadius: 36,
    backgroundColor: Colors.cautionLight,
    alignItems: 'center', justifyContent: 'center',
  },
  disclaimerTopIcon: { fontSize: 32 },
  disclaimerPageTitle: {
    fontSize: 24, fontWeight: '800', color: Colors.text, textAlign: 'center',
    fontFamily: BrandFonts.heading || undefined,
  },
  disclaimerPageSubtitle: {
    fontSize: 13, color: Colors.textMuted, textAlign: 'center', fontWeight: '500',
  },
  disclaimerBlocks: { gap: 10 },
  disclaimerBlock: {
    flexDirection: 'row', gap: 12, alignItems: 'flex-start',
    backgroundColor: Colors.card,
    borderRadius: 16, padding: 16,
    borderWidth: 1, borderColor: Colors.border,
  },
  disclaimerBlockIcon: { fontSize: 20, marginTop: 1 },
  disclaimerBlockTitle: {
    fontSize: 14, fontWeight: '800', color: Colors.text, marginBottom: 4,
  },
  disclaimerBlockBody: {
    fontSize: 13, color: Colors.textLight, lineHeight: 19,
  },
  checkRow: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 12,
    backgroundColor: Colors.cautionLight,
    borderRadius: 16, padding: 16,
    borderWidth: 1.5, borderColor: Colors.caution,
  },
  checkboxLarge: {
    width: 26, height: 26, borderRadius: 7,
    borderWidth: 2, borderColor: Colors.caution,
    backgroundColor: Colors.white,
    alignItems: 'center', justifyContent: 'center',
    marginTop: 1, flexShrink: 0,
  },
  checkboxLargeChecked: { backgroundColor: Colors.caution, borderColor: Colors.caution },
  checkmarkLarge: { color: Colors.white, fontSize: 15, fontWeight: '900' },
  checkRowLabel: {
    flex: 1, fontSize: 13, color: Colors.cautionDark,
    lineHeight: 20, fontWeight: '600',
  },
  logoCircle: {
    width: 96, height: 96, borderRadius: 48,
    alignItems: 'center', justifyContent: 'center',
  },
});
