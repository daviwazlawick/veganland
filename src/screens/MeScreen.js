import React, { useCallback, useState } from 'react';
import { View, Text, ScrollView, Pressable, Platform, Linking, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { LANGUAGES, t } from '../i18n';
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

  async function openAdmin() {
    try { await WebBrowser.openBrowserAsync(await apiAdminHandoff(token)); }
    catch { await WebBrowser.openBrowserAsync(`${API_URL}/admin?token=${token}`); }
  }

  return (
    <View style={s.root}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: insets.top + 16, paddingBottom: insets.bottom + 40, paddingHorizontal: 18, maxWidth: 720, width: '100%', alignSelf: 'center' }}>
        <View style={s.head}>
          <View style={s.avatar}><Ionicons name="person" size={26} color={C.deep} /></View>
          <View style={{ flex: 1 }}>
            <Text style={s.name} numberOfLines={1}>{name}</Text>
            <Text style={s.sub} numberOfLines={1}>{planLabel}{usageText ? `  ·  ${usageText}` : ''}</Text>
          </View>
        </View>

        <Text style={s.group}>{t(language, 'me.group_you')}</Text>
        <ListGroup>
          <ListRow icon="person-outline" label={t(language, 'me.edit_profile')} onPress={() => navigation.navigate('EditPersonal')} />
          <ListRow icon="flag-outline" label={t(language, 'me.goals')} onPress={() => navigation.navigate('NutritionGoals')} />
          <ListRow icon="leaf-outline" label={t(language, 'me.diet')} onPress={() => navigation.navigate('ProfileSetup')} />
          <ListRow icon="sparkles-outline" label={t(language, 'me.my_plan')} onPress={() => navigation.navigate('OnboardingV2', { edit: true })} />
          <ListRow icon="options-outline" label={t(language, 'me.precise')} onPress={() => navigation.navigate('OnboardingV2', { edit: true, precise: true })} />
          <ListRow icon="scan-outline" label={t(language, 'home.recent_scans')} value={scanHistory.length ? String(scanHistory.length) : undefined} onPress={() => navigation.navigate('History')} />
        </ListGroup>

        <Text style={s.group}>{t(language, 'me.group_app')}</Text>
        <ListGroup>
          <ListRow icon="card-outline" label={t(language, 'me.subscription')} value={planLabel}
            onPress={() => (paid && Platform.OS !== 'web'
              ? Linking.openURL(Platform.OS === 'ios' ? 'https://apps.apple.com/account/subscriptions' : 'https://play.google.com/store/account/subscriptions')
              : navigation.navigate('Paywall', { currentPlan: userType }))} />
          {!HIDE_REFERRAL && <ListRow icon="gift-outline" label={t(language, 'referral.profile_card_title')} onPress={() => navigation.navigate('Referral')} />}
          <ListRow icon="language-outline" label={t(language, 'profile.language')} value={curLang?.name} onPress={() => setLangOpen(true)} />
        </ListGroup>

        <Text style={s.group}>{t(language, 'profile.account')}</Text>
        <ListGroup>
          {userType === 'admin' && <ListRow icon="shield-outline" label="Admin Panel" onPress={openAdmin} />}
          <ListRow icon="document-text-outline" label={t(language, 'profile.terms')} onPress={() => WebBrowser.openBrowserAsync(`${legalBase}/terms`)} />
          <ListRow icon="lock-closed-outline" label={t(language, 'profile.privacy')} onPress={() => WebBrowser.openBrowserAsync(`${legalBase}/privacy`)} />
          <ListRow icon="information-circle-outline" label={t(language, 'profile.imprint')} onPress={() => WebBrowser.openBrowserAsync(`${legalBase}/imprint`)} />
        </ListGroup>
        <ListGroup style={{ marginTop: 14 }}>
          <ListRow icon="log-out-outline" label={t(language, 'profile.sign_out')} onPress={logout} danger chevron={false} />
          <ListRow icon="trash-outline" label={t(language, 'profile.delete_account')} onPress={() => navigation.navigate('DeleteAccount')} danger chevron={false} />
        </ListGroup>
        <Text style={s.about}>{t(language, 'profile.about_text')}</Text>
      </ScrollView>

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
  head: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 8 },
  avatar: { width: 54, height: 54, borderRadius: 27, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 22, color: C.ink, ...font('heading') },
  sub: { fontSize: 14, color: C.muted, marginTop: 2, ...font('body') },
  group: { fontSize: 13, color: C.muted, marginTop: 22, marginBottom: 8, marginLeft: 4, textTransform: 'uppercase', letterSpacing: 0.6, ...font('bodyBold') },
  about: { fontSize: 12, color: C.muted, textAlign: 'center', marginTop: 22, lineHeight: 17, ...font('body') },
});
