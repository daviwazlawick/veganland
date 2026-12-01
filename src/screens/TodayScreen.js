import React, { useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useNutrition } from '../context/NutritionContext';
import { t } from '../i18n';
import { dayBalance } from '../utils/dayBalance';
import DayRing from '../components/DayRing';
import { usePlan, nextMeal, mealTypeFor, sessionForDay } from '../v2/usePlan';
import { v2LogMeal, localDate } from '../v2/api';
import { s2 } from '../v2/strings';
import { useTourTarget } from '../v2/Walkthrough';
import { font } from '../theme/type';
import { C } from '../theme/novaqi';

const hhmm = iso => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export default function TodayScreen({ navigation }) {
  const { language, profile, streak } = useApp();
  const { token } = useAuth();
  const { goals, todayTotals, todayLog, todayBurned, refresh } = useNutrition();
  const { plan } = usePlan();
  const T = s2(language);
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const tourDay = useTourTarget('home.pill');

  const diet = plan?.diet;
  const session = sessionForDay(plan?.workout);
  const doneKeys = useMemo(() => new Set(todayLog.map(e => e.plan_meal_key).filter(Boolean)), [todayLog]);
  const pending = (diet?.meals || []).filter(m => !doneKeys.has(m.key));
  const meal = pending.length ? nextMeal({ meals: pending }) : null;

  async function ate() {
    if (!meal || busy) return;
    setBusy(true);
    try {
      await v2LogMeal(token, meal, localDate(), mealTypeFor(meal));
      await refresh?.();
    } catch {}
    setBusy(false);
  }

  const timeline = useMemo(() => {
    const items = [];
    const seen = new Set();
    for (const e of todayLog) {
      if (e.product_name === 'Water' && Number(e.water_ml) > 0) continue;
      if (e.plan_meal_key) {
        if (seen.has(e.plan_meal_key)) continue;
        seen.add(e.plan_meal_key);
        const m = (diet?.meals || []).find(x => x.key === e.plan_meal_key);
        items.push({ id: `m${e.plan_meal_key}`, time: m?.time || hhmm(e.consumed_at), label: m?.name || e.product_name, done: true });
      } else {
        items.push({ id: `e${e.id}`, time: hhmm(e.consumed_at), label: e.product_name, done: true });
      }
    }
    for (const m of pending) items.push({ id: `p${m.key}`, time: m.time, label: m.name, done: false });
    items.sort((a, b) => String(a.time).localeCompare(String(b.time)));
    if (session) items.push({ id: 'workout', time: '', label: `${session.key} · ${session.title}`, done: false, workout: true });
    return items;
  }, [todayLog, pending.length, diet, session]);

  const goalKcal = goals?.calories_kcal || plan?.targets?.calories_kcal || 0;
  const goalProt = goals?.protein_g || plan?.targets?.protein_g || 0;
  const goalWater = goals?.water_ml || 2500;
  const kcal = todayTotals.calories_kcal || 0;
  const left = dayBalance({ goal: goalKcal, eaten: kcal, burned: todayBurned });
  const prot = todayTotals.protein_g || 0;
  const water = todayTotals.water_ml || 0;
  const name = (profile?.name || '').trim().split(' ')[0];

  return (
    <View style={s.root}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[s.scroll, { paddingTop: insets.top + 12, paddingBottom: 32 }]}>
        <View style={s.hd}>
          <Text style={s.title} numberOfLines={1}>{name ? t(language, 'today.title', { name }) : t(language, 'today.title_noname')}</Text>
          {streak > 0 && <View style={s.pill}><Text style={s.pillText}>{t(language, 'today.streak', { n: streak })}</Text></View>}
        </View>

        {!plan ? (
          <Pressable onPress={() => navigation.navigate('OnboardingV2', { edit: true })} style={s.make} accessibilityRole="button">
            <Text style={s.makeText}>{T.diet.makePlan}</Text>
            <Ionicons name="arrow-forward" size={20} color="#fff" />
          </Pressable>
        ) : meal ? (
          <View style={s.next}>
            <Text style={s.nextLabel}>{t(language, 'today.now')} · {meal.time}</Text>
            <Text style={s.nextTitle} numberOfLines={2}>{meal.name}{meal.items?.length ? `: ${meal.items.slice(0, 3).map(i => i.food).join(', ')}` : ''}</Text>
            <Text style={s.nextSub}>{meal.kcal} kcal{meal.protein_g ? ` · P ${Math.round(meal.protein_g)} g` : ''}</Text>
            <View style={s.nextRow}>
              <Pressable onPress={ate} disabled={busy} accessibilityRole="button" style={({ pressed }) => [s.btnGreen, { opacity: busy ? 0.6 : pressed ? 0.85 : 1 }]}>
                <Text style={s.btnText}>{t(language, 'today.ate')}</Text>
              </Pressable>
              <Pressable onPress={() => navigation.navigate('Plan', { tab: 'diet' })} accessibilityRole="button" style={s.btnDark}>
                <Text style={s.btnText}>{t(language, 'today.swap')}</Text>
              </Pressable>
            </View>
          </View>
        ) : session ? (
          <Pressable onPress={() => navigation.navigate('Plan', { tab: 'workout' })} style={s.next} accessibilityRole="button">
            <Text style={s.nextLabel}>{T.home.workoutToday}{session.duration_min ? ` · ${session.duration_min} min` : ''}</Text>
            <Text style={s.nextTitle}>{session.key} · {session.title}</Text>
            <Text style={s.nextSub}>{session.exercises?.length} {session.exercises?.length === 1 ? T.home.exercise : T.home.exercises}</Text>
          </Pressable>
        ) : (
          <View style={s.next}><Text style={s.nextTitle}>{t(language, 'today.all_done')}</Text></View>
        )}

        <Pressable ref={tourDay.ref} onLayout={tourDay.measure} onPress={() => navigation.navigate('Diary')} accessibilityRole="button" style={s.card}>
          <View style={s.ringRow}>
            <DayRing value={kcal} max={goalKcal} size={84} />
            <View style={{ flex: 1 }}>
              <Text style={s.left}>{Math.round(left)} <Text style={s.lb}>{t(language, 'today.left')}</Text></Text>
              <Text style={s.lb}>{t(language, 'nutrition.protein')} {Math.round(prot)}/{Math.round(goalProt)} g</Text>
              <View style={s.bar}><View style={[s.fill, { width: `${goalProt ? Math.min(100, (prot / goalProt) * 100) : 0}%` }]} /></View>
              <Text style={s.lb}>{t(language, 'nutrition.water')} {(water / 1000).toFixed(1)}/{(goalWater / 1000).toFixed(1)} L</Text>
              <View style={s.bar}><View style={[s.fill, { width: `${Math.min(100, (water / goalWater) * 100)}%`, backgroundColor: '#0E7490' }]} /></View>
            </View>
          </View>
        </Pressable>

        {timeline.length > 0 && (
          <View style={s.card}>
            <Text style={[s.lb, { marginBottom: 4 }]}>{t(language, 'today.your_day')}</Text>
            {timeline.map((it, i) => (
              <Pressable key={it.id} onPress={() => navigation.navigate(it.workout ? 'Plan' : 'Diary', it.workout ? { tab: 'workout' } : undefined)}
                accessibilityRole="button" style={[s.tl, i > 0 && s.tlRule]}>
                <Text style={s.tlTime}>{it.time}</Text>
                <Text style={s.tlLabel} numberOfLines={1}>{it.label}</Text>
                <View style={[s.ck, !it.done && s.ckOff]}>{it.done ? <Ionicons name="checkmark" size={13} color="#fff" /> : null}</View>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 14, maxWidth: 720, width: '100%', alignSelf: 'center' },
  hd: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  title: { flex: 1, fontSize: 26, color: C.ink, ...font('display') },
  pill: { backgroundColor: C.card, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  pillText: { fontSize: 12, color: C.ink, ...font('bold') },
  make: { backgroundColor: C.deep, borderRadius: 18, padding: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  makeText: { color: '#fff', fontSize: 17, ...font('bold') },
  next: { backgroundColor: C.forest, borderRadius: 20, padding: 16, marginBottom: 12 },
  nextLabel: { fontSize: 12, color: '#9FD3B3', ...font('bold') },
  nextTitle: { fontSize: 20, color: '#fff', marginTop: 4, ...font('heading') },
  nextSub: { fontSize: 13, color: 'rgba(255,255,255,0.75)', marginTop: 4, ...font('body') },
  nextRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  btnGreen: { backgroundColor: C.green, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10 },
  btnDark: { backgroundColor: '#22352A', borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10 },
  btnText: { color: '#fff', fontSize: 14, ...font('bold') },
  card: { backgroundColor: C.card, borderRadius: 20, padding: 14, marginBottom: 12 },
  ringRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  left: { fontSize: 22, color: C.ink, marginBottom: 2, ...font('display') },
  lb: { fontSize: 12, color: C.muted, ...font('bold') },
  bar: { height: 5, borderRadius: 3, backgroundColor: C.rule, marginTop: 3, marginBottom: 6, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: C.green },
  tl: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  tlRule: { borderTopWidth: 1, borderTopColor: C.rule },
  tlTime: { width: 44, fontSize: 13, color: C.deep, ...font('bold') },
  tlLabel: { flex: 1, fontSize: 14, color: C.ink, ...font('bodyBold') },
  ck: { width: 20, height: 20, borderRadius: 10, backgroundColor: C.green, alignItems: 'center', justifyContent: 'center' },
  ckOff: { backgroundColor: '#E4E8E2' },
});
