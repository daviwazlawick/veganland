// Aba Plano do NovaQI: Dieta e Treino num lugar só, com seletor no topo.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useApp } from '../context/AppContext';
import { font } from '../theme/type';
import { C } from '../theme/novaqi';
import { s2 } from './strings';
import DietPlanScreen from './DietPlanScreen';
import WorkoutScreen from './WorkoutScreen';

const KEY = '@novaqi_plan_tab';

export default function PlanScreen({ navigation, route }) {
  const { language } = useApp();
  const T = s2(language);
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState('diet');
  const fromParam = useRef(false); // o pedido explícito de uma aba vence o valor guardado

  useEffect(() => {
    AsyncStorage.getItem(KEY).then(v => { if (!fromParam.current && (v === 'diet' || v === 'workout')) setTab(v); }).catch(() => {});
  }, []);
  useEffect(() => {
    const p = route?.params?.tab;
    if (p === 'diet' || p === 'workout') {
      fromParam.current = true;
      setTab(p);
      AsyncStorage.setItem(KEY, p).catch(() => {});
      navigation.setParams({ tab: undefined });
    }
  }, [route?.params?.tab]);

  const pick = k => { setTab(k); AsyncStorage.setItem(KEY, k).catch(() => {}); };

  return (
    <View style={s.root}>
      <View style={[s.head, { paddingTop: insets.top + 12 }]}>
        <View style={s.seg}>
          {[['diet', T.tabs.diet], ['workout', T.tabs.workout]].map(([k, label]) => (
            <Pressable key={k} onPress={() => pick(k)} accessibilityRole="tab" accessibilityState={{ selected: tab === k }}
              style={[s.segItem, tab === k && s.segOn]}>
              <Text style={[s.segText, tab === k && s.segTextOn]}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <View style={{ flex: 1 }}>
        {tab === 'diet'
          ? <DietPlanScreen navigation={navigation} embedded />
          : <WorkoutScreen navigation={navigation} embedded />}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  head: { paddingHorizontal: 18, paddingBottom: 6, alignItems: 'center' },
  seg: { flexDirection: 'row', backgroundColor: '#E4E8E2', borderRadius: 14, padding: 3, width: '100%', maxWidth: 420 },
  segItem: { flex: 1, paddingVertical: 10, borderRadius: 11, alignItems: 'center' },
  segOn: { backgroundColor: C.card },
  segText: { fontSize: 15, color: C.muted, ...font('bodyBold') },
  segTextOn: { color: C.ink },
});
