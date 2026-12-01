import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import BottomSheet from './BottomSheet';
import WaterPicker from './WaterPicker';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useNutrition } from '../context/NutritionContext';
import { logFunnelEvent } from '../services/funnelService';
import { navigationRef } from '../navigation/navigationRef';
import { t } from '../i18n';
import { font } from '../theme/type';
import { C } from '../theme/novaqi';

const ACTIONS = [
  { id: 'plate', icon: 'restaurant-outline', labelKey: 'add_sheet.plate', go: ['PlateAnalysis'] },
  { id: 'food', icon: 'search-outline', labelKey: 'add_sheet.food', go: ['NutritionDashboard', { openAddFood: true }] },
  { id: 'exercise', icon: 'barbell-outline', labelKey: 'add_sheet.exercise', go: ['ExerciseLog'] },
  { id: 'weight', icon: 'speedometer-outline', labelKey: 'add_sheet.weight', go: ['NutritionDashboard', { openWeight: true }] },
  { id: 'measures', icon: 'body-outline', labelKey: 'add_sheet.measures', go: ['EditPersonal', { section: 'body' }] },
];

export default function AddSheet({ visible, onClose }) {
  const { language } = useApp();
  const { token } = useAuth();
  const { logConsumption } = useNutrition();
  const [logging, setLogging] = useState(false);

  const act = (id, go) => {
    logFunnelEvent('add_sheet_action', { action: id }, token);
    onClose();
    if (navigationRef.isReady()) navigationRef.navigate(go[0], go[1]);
  };

  async function logWater(ml) {
    if (logging) return;
    setLogging(true);
    logFunnelEvent('add_sheet_action', { action: 'water', ml }, token);
    try { await logConsumption({ product_name: 'Water', source: 'manual', water_ml: ml, meal_type: null }); } catch {}
    setLogging(false);
    onClose();
  }

  return (
    <BottomSheet visible={visible} onClose={onClose} title={t(language, 'add_sheet.title')}>
      <Pressable
        onPress={() => act('scan', ['Scan'])}
        accessibilityRole="button"
        style={({ pressed }) => [s.scan, pressed && { opacity: 0.9 }]}
      >
        <Ionicons name="scan-outline" size={30} color="#fff" />
        <View style={{ flex: 1 }}>
          <Text style={s.scanTitle}>{t(language, 'add_sheet.scan')}</Text>
          <Text style={s.scanSub}>{t(language, 'add_sheet.scan_sub')}</Text>
        </View>
        <Ionicons name="chevron-forward" size={20} color="rgba(255,255,255,0.7)" />
      </Pressable>
      <View style={s.grid}>
        {ACTIONS.map(a => (
          <Pressable
            key={a.id}
            onPress={() => act(a.id, a.go)}
            accessibilityRole="button"
            style={({ pressed }) => [s.tile, pressed && { opacity: 0.7 }]}
          >
            <Ionicons name={a.icon} size={22} color={C.deep} />
            <Text style={s.tileText} numberOfLines={2}>{t(language, a.labelKey)}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.waterBox}>
        <Text style={s.waterTitle}><Ionicons name="water-outline" size={14} color="#06B6D4" /> {t(language, 'add_sheet.water')}</Text>
        <WaterPicker language={language} onPick={logWater} disabled={logging} variant="inline" />
      </View>
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  scan: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: C.forest, borderRadius: 20, padding: 18 },
  scanTitle: { color: '#fff', fontSize: 18, ...font('heading') },
  scanSub: { color: 'rgba(255,255,255,0.75)', fontSize: 13, marginTop: 2, ...font('body') },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '31%', flexGrow: 1, backgroundColor: C.card, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 8, alignItems: 'center', gap: 6 },
  tileText: { fontSize: 13, color: C.ink, textAlign: 'center', ...font('bodyBold') },
  waterBox: { backgroundColor: C.card, borderRadius: 16, padding: 14, gap: 10 },
  waterTitle: { fontSize: 14, color: C.ink, ...font('bold') },
});
