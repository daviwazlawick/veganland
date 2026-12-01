import React, { useCallback, useState } from 'react';
import { View, Text, ScrollView, Pressable, Platform, Linking, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { LANGUAGES, t, localeFor } from '../i18n';
import { DIETS } from '../constants/diets';
import { ALLERGIES } from '../constants/allergies';
import { useNutrition } from '../context/NutritionContext';
import { useReferral } from '../context/ReferralContext';
import { usePlan } from '../v2/usePlan';
import Brand from '../brand';
import { apiGetMe, apiAdminHandoff } from '../services/apiService';
import { HIDE_REFERRAL } from '../constants/features';
import ListRow, { ListGroup } from '../components/ListRow';
import BottomSheet from '../components/BottomSheet';
import { font } from '../theme/type';
import { C } from '../theme/novaqi';

const API_URL = (process.env.EXPO_PUBLIC_API_URL || '').replace(/\/$/, '');

export default function MeScreen({ navigation }) {
  const { language, setLanguage, profile, monthlyScanCount, scanHistory } = useApp();
  const { user, token, logout } = useAuth();
  const insets = useSafeAreaInsets();
  const [usage, setUsage] = useState(null);
  const [userType, setUserType] = useState('free');
  const [langOpen, setLangOpen] = useState(false);
  const [accOpen, setAccOpen] = useState(false);
  const { goals, bodyProfile } = useNutrition();
  const { stats: referralStats } = useReferral();
  const { plan } = usePlan();

  useFocusEffect(useCallback(() => {
    if (!token) return;
    apiGetMe(token).then(data => {
      setUsage(data.usage);
      if (data.user?.user_type) setUserType(data.user.user_type);
    }).catch(() => {});
  }, [token]));

  const legalBase = `https://${Brand.domain}/legal`;
  const planLabel = {
    free: t(language, 'profile.plan_free'),
    starter: t(language, 'profile.plan_starter'),
    premium: t(language, 'profile.plan_premium'),
    admin: t(language, 'profile.plan_admin'),
  }[userType] || userType;
  const paid = userType === 'starter' || userType === 'premium';
  const name = profile?.name || user?.email;
  const usageText = usage
    ? (usage.limit === null ? t(language, 'profile.plan_unlimited') : `${usage.count} / ${usage.limit}`)
    : null;
  const curLang = LANGUAGES.find(l => l.code === language);
  const age = bodyProfile?.birth_date ? Math.floor((Date.now() - new Date(bodyProfile.birth_date)) / (365.25 * 24 * 3600 * 1000)) : null;
  const bodySub = bodyProfile?.height_cm && bodyProfile?.weight_kg && age
    ? t(language, 'me.body_sub', { age, h: Math.round(bodyProfile.height_cm), w: Number(bodyProfile.weight_kg).toLocaleString(undefined, { maximumFractionDigits: 1 }) })
    : undefined;
  const goalsSub = goals?.calories_kcal
    ? t(language, 'me.goals_sub', { kcal: Math.round(goals.calories_kcal).toLocaleString(), p: Math.round(goals.protein_g || 0), c: Math.round(goals.carbs_g || 0), f: Math.round(goals.fat_g || 0) })
    : undefined;
  const diet = profile ? DIETS.find(d => d.id === profile.dietId) : null;
  const allergyNames = (profile?.allergyIds || []).map(id => ALLERGIES.find(a => a.id === id)).filter(Boolean).map(a => a.label[language] || a.label.en);
  const dietSub = diet ? [diet.label[language] || diet.label.en, ...allergyNames].join(' · ') : undefined;
  const planSub = plan?.workout?.split_name || undefined;
  const inviteSub = t(language, 'me.invite_sub', { done: referralStats?.credit_count || 0, total: referralStats?.referrals_needed || 3 });
  const renews = usage?.resets_at ? t(language, 'profile.renews_on', { date: new Date(usage.resets_at).toLocaleDateString(localeFor(language)) }) : null;

  async function openAdmin() {
    try { await WebBrowser.openBrowserAsync(await apiAdminHandoff(token)); }
    catch { await WebBrowser.openBrowserAsync(`${API_URL}/admin?token=${token}`); }
  }

  return (
    <View style={s.root}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: insets.top + 16, paddingBottom: insets.bottom + 40, paddingHorizontal: 18, maxWidth: 720, width: '100%', alignSelf: 'center' }}>
        <Pressable style={s.headCard} onPress={() => navigation.navigate('EditPersonal', { section: 'profile' })} accessibilityRole="button">
          <View style={s.avatar}><Text style={s.avatarText}>{(name || '?').trim().charAt(0).toUpperCase()}</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{name}</Text>
            <Text style={s.sub} numberOfLines={1}>{planLabel}{renews ? ` · ${renews}` : ''}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={C.muted} />
        </Pressable>

        <Text style={s.group}>{t(language, 'me.group_you')}</Text>
        <ListGroup>
          <ListRow icon="body-outline" label={t(language, 'me.body')} sub={bodySub} onPress={() => navigation.navigate('EditPersonal', { section: 'body' })} />
          <ListRow icon="flag-outline" label={t(language, 'me.goals')} sub={goalsSub} onPress={() => navigation.navigate('NutritionGoals')} />
          <ListRow icon="leaf-outline" label={t(language, 'me.diet')} sub={dietSub} onPress={() => navigation.navigate('ProfileSetup')} />
          <ListRow icon="sparkles-outline" label={t(language, 'me.my_plan')} sub={planSub} onPress={() => navigation.navigate('OnboardingV2', { edit: true })} />
          <ListRow icon="options-outline" label={t(language, 'me.precise')} onPress={() => navigation.navigate('OnboardingV2', { edit: true, precise: true })} />
        </ListGroup>

        <Text style={s.group}>{t(language, 'me.group_app')}</Text>
        <ListGroup>
          <ListRow icon="card-outline" label={t(language, 'me.subscription')} value={planLabel}
            onPress={() => (paid && Platform.OS !== 'web'
              ? Linking.openURL(Platform.OS === 'ios' ? 'https://apps.apple.com/account/subscriptions' : 'https://play.google.com/store/account/subscriptions')
              : navigation.navigate('Paywall', { currentPlan: userType }))} />
          {!HIDE_REFERRAL && <ListRow icon="gift-outline" label={t(language, 'referral.profile_card_title')} sub={inviteSub} onPress={() => navigation.navigate('Referral')} />}
          <ListRow icon="language-outline" label={t(language, 'me.prefs')} value={curLang?.name} onPress={() => setLangOpen(true)} />
          <ListRow icon="shield-checkmark-outline" label={t(language, 'me.account')} onPress={() => setAccOpen(true)} />
          {userType === 'admin' && <ListRow icon="shield-outline" label="Admin Panel" onPress={openAdmin} />}
        </ListGroup>

        <ListGroup style={{ marginTop: 14 }}>
          <ListRow icon="log-out-outline" label={t(language, 'profile.sign_out')} onPress={logout} danger chevron={false} />
        </ListGroup>
        <Text style={s.about}>{t(language, 'profile.about_text')}</Text>
      </ScrollView>

      <BottomSheet visible={accOpen} onClose={() => setAccOpen(false)} title={t(language, 'me.account')}>
        <ListGroup>
          <ListRow icon="document-text-outline" label={t(language, 'profile.terms')} onPress={() => WebBrowser.openBrowserAsync(`${legalBase}/terms`)} />
          <ListRow icon="lock-closed-outline" label={t(language, 'profile.privacy')} onPress={() => WebBrowser.openBrowserAsync(`${legalBase}/privacy`)} />
          <ListRow icon="information-circle-outline" label={t(language, 'profile.imprint')} onPress={() => WebBrowser.openBrowserAsync(`${legalBase}/imprint`)} />
        </ListGroup>
        <ListGroup>
          <ListRow icon="trash-outline" label={t(language, 'profile.delete_account')} onPress={() => { setAccOpen(false); navigation.navigate('DeleteAccount'); }} danger chevron={false} />
        </ListGroup>
      </BottomSheet>

      <BottomSheet visible={langOpen} onClose={() => setLangOpen(false)} title={t(language, 'profile.language')}>
        <ListGroup>
          {LANGUAGES.map(l => (
            <ListRow key={l.code} label={`${l.flag}  ${l.name}`} chevron={false}
              value={language === l.code ? '✓' : undefined}
              onPress={() => { setLanguage(l.code); setLangOpen(false); }} />
          ))}
        </ListGroup>
      </BottomSheet>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  headCard: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.card, borderRadius: 20, padding: 14, marginBottom: 4 },
  avatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontSize: 18, ...font('display') },
  name: { fontSize: 18, color: C.ink, ...font('heading') },
  sub: { fontSize: 14, color: C.muted, marginTop: 2, ...font('body') },
  group: { fontSize: 13, color: C.muted, marginTop: 22, marginBottom: 8, marginLeft: 4, textTransform: 'uppercase', letterSpacing: 0.6, ...font('bodyBold') },
  about: { fontSize: 12, color: C.muted, textAlign: 'center', marginTop: 22, lineHeight: 17, ...font('body') },
});
