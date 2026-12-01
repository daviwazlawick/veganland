import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useNutrition } from '../context/NutritionContext';
import { t } from '../i18n';
import { effectiveStatus, STATUS_CONFIG } from '../utils/scanStatus';
import ListRow, { ListGroup } from '../components/ListRow';
import { usePlan } from '../v2/usePlan';
import { v2WorkoutState, v2WorkoutRecords, localDate } from '../v2/api';
import { font } from '../theme/type';
import { C } from '../theme/novaqi';

const DAY_MS = 24 * 3600 * 1000;

export default function ProgressScreen({ navigation }) {
  const { language, profile, scanHistory } = useApp();
  const { token } = useAuth();
  const { goals, getReport, weightHistory, measurementsHistory } = useNutrition();
  const { plan } = usePlan();
  const insets = useSafeAreaInsets();
  const [period, setPeriod] = useState('week');
  const [rows, setRows] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [records, setRecords] = useState(0);
  const days = period === 'week' ? 7 : 30;

  const dates = useMemo(() => {
    const out = [];
    for (let i = days - 1; i >= 0; i--) out.push(localDate(new Date(Date.now() - i * DAY_MS)));
    return out;
  }, [days]);

  useFocusEffect(useCallback(() => {
    if (!token) return;
    getReport(dates[0], dates[dates.length - 1]).then(r => setRows(Array.isArray(r?.rows) ? r.rows : Array.isArray(r) ? r : [])).catch(() => {});
    v2WorkoutState(token, localDate()).then(r => setSessions(r?.sessions || [])).catch(() => {});
    v2WorkoutRecords(token, localDate(new Date(Date.now() - 6 * DAY_MS))).then(r => setRecords(Number(r?.count) || 0)).catch(() => setRecords(0));
  }, [token, dates[0], dates.length]));

  const perDay = useMemo(() => {
    const m = {};
    for (const r of rows) {
      const d = String(r.day || r.local_date || '').slice(0, 10);
      if (d) m[d] = (m[d] || 0) + (Number(r.calories_kcal) || 0);
    }
    return dates.map(d => ({ d, kcal: m[d] || 0 }));
  }, [rows, dates]);

  const goalKcal = goals?.calories_kcal || plan?.targets?.calories_kcal || 0;
  const logged = perDay.filter(x => x.kcal > 0);
  const avg = logged.length ? Math.round(logged.reduce((a, x) => a + x.kcal, 0) / logged.length) : 0;
  const maxBar = Math.max(goalKcal, ...perDay.map(x => x.kcal), 1);
  const today = localDate();

  const w0 = weightHistory?.[0];
  const w1 = weightHistory?.[1];
  const wDelta = w0 && w1 ? Number(w0.weight_kg) - Number(w1.weight_kg) : null;
  const waistRow = (measurementsHistory || []).find(m => m.waist_cm != null);
  const waistDays = waistRow ? Math.max(0, Math.floor((Date.now() - new Date(waistRow.recorded_at)) / DAY_MS)) : null;

  const sched = Array.isArray(plan?.workout?.schedule) ? plan.workout.schedule : [];
  const planned = sched.filter(k => k && !/rest|descanso/i.test(k)).length;
  const weekStart = localDate(new Date(Date.now() - 6 * DAY_MS));
  const doneWeek = new Set(sessions.map(x => String(x.local_date).slice(0, 10)).filter(d => d >= weekStart)).size;

  const scans = scanHistory.slice(0, 4).map(scan => ({ scan, cfg: STATUS_CONFIG[effectiveStatus(scan, profile)] }));

  return (
    <View style={s.root}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[s.scroll, { paddingTop: insets.top + 12, paddingBottom: 32 }]}>
        <View style={s.hd}>
          <Text style={s.title}>{t(language, 'prog.title')}</Text>
          <View style={s.seg}>
            {['week', 'month'].map(p => (
              <Pressable key={p} onPress={() => setPeriod(p)} accessibilityRole="tab" accessibilityState={{ selected: period === p }} style={[s.segItem, period === p && s.segOn]}>
                <Text style={[s.segText, period === p && s.segTextOn]}>{t(language, `prog.${p}`)}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={s.card}>
          <Text style={s.lb}>{t(language, 'prog.cal_title', { avg: avg ? avg.toLocaleString() : '—', goal: goalKcal ? goalKcal.toLocaleString() : '—' })}</Text>
          <View style={s.chart}>
            {perDay.map(x => (
              <View key={x.d} style={[s.col]}>
                <View style={[s.bar, { height: `${Math.max(3, (x.kcal / maxBar) * 100)}%`, backgroundColor: x.d === today ? C.amber : C.green, opacity: x.kcal ? 0.9 : 0.25 }]} />
              </View>
            ))}
          </View>
        </View>

        <View style={s.card}>
          <View style={s.rowBetween}>
            <Text style={s.lb}>{t(language, 'prog.weight')}</Text>
            <Text style={s.big}>
              {w0 ? `${Number(w0.weight_kg).toLocaleString(undefined, { maximumFractionDigits: 1 })} kg` : '—'}
              {wDelta != null && wDelta !== 0 ? <Text style={{ color: wDelta < 0 ? C.deep : C.amber }}>{`  ${wDelta > 0 ? '+' : '−'}${Math.abs(wDelta).toFixed(1)}`}</Text> : null}
            </Text>
          </View>
          {waistRow ? <Text style={[s.lb, { marginTop: 4 }]}>{t(language, 'prog.waist', { cm: waistRow.waist_cm, d: waistDays })}</Text> : null}
        </View>

        <View style={s.card}>
          <View style={s.rowBetween}>
            <Text style={s.lb}>{t(language, 'prog.workouts')}</Text>
            <Text style={s.big}>{planned ? t(language, 'prog.workouts_val', { done: doneWeek, total: planned }) : String(doneWeek)}</Text>
          </View>
          {records > 0 ? <Text style={[s.lb, { marginTop: 4, color: C.deep }]}>{t(language, 'prog.records', { n: records })}</Text> : null}
        </View>

        <View style={s.card}>
          <View style={[s.rowBetween, { marginBottom: 2 }]}>
            <Text style={s.lb}>{t(language, 'prog.scans')}</Text>
            {scanHistory.length > 4 ? (
              <Pressable onPress={() => navigation.navigate('History')} accessibilityRole="button"><Text style={s.link}>{t(language, 'home.see_all')} ({scanHistory.length})</Text></Pressable>
            ) : null}
          </View>
          {scans.length === 0 ? <Text style={s.empty}>{t(language, 'prog.empty_scans')}</Text> : scans.map(({ scan, cfg }, i) => (
            <Pressable key={i} onPress={() => navigation.navigate('Result', { result: scan })} accessibilityRole="button" style={[s.mi, i > 0 && s.miRule]}>
              <View style={{ flex: 1 }}>
                <Text style={s.miTitle} numberOfLines={1}>{scan.title || scan.product_name}</Text>
                <Text style={[s.miSub, { color: cfg.color }]}>{t(language, cfg.labelKey)}{scan.date ? ` · ${new Date(scan.date).toLocaleDateString()}` : ''}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={C.muted} />
            </Pressable>
          ))}
        </View>

        <ListGroup>
          <ListRow icon="book-outline" label={t(language, 'prog.diary_link')} onPress={() => navigation.navigate('Diary')} />
        </ListGroup>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  scroll: { paddingHorizontal: 14, maxWidth: 720, width: '100%', alignSelf: 'center' },
  hd: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  title: { fontSize: 26, color: C.ink, ...font('display') },
  seg: { flexDirection: 'row', backgroundColor: '#E4E8E2', borderRadius: 999, padding: 3 },
  segItem: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999 },
  segOn: { backgroundColor: C.forest },
  segText: { fontSize: 13, color: C.muted, ...font('bold') },
  segTextOn: { color: '#fff' },
  card: { backgroundColor: C.card, borderRadius: 20, padding: 14, marginBottom: 12 },
  lb: { fontSize: 12, color: C.muted, ...font('bold') },
  big: { fontSize: 18, color: C.ink, ...font('heading') },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 90, marginTop: 10 },
  col: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  bar: { width: '100%', borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  link: { fontSize: 13, color: C.deep, ...font('bold') },
  empty: { fontSize: 14, color: C.muted, paddingVertical: 10, ...font('body') },
  mi: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  miRule: { borderTopWidth: 1, borderTopColor: C.rule },
  miTitle: { fontSize: 15, color: C.ink, ...font('bodyBold') },
  miSub: { fontSize: 12, marginTop: 2, ...font('bold') },
});
