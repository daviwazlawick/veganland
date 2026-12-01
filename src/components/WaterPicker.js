import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { t } from '../i18n';

export const WATER_PRESETS = [
  { ml: 150, cups: '¾' },
  { ml: 250, cups: '1' },
  { ml: 330, cups: '1⅓' },
  { ml: 500, cups: '2' },
  { ml: 750, cups: '3' },
];
export const WATER_PRESETS_ML = WATER_PRESETS.map(p => p.ml);

const MAX_ML = 5000;

export default function WaterPicker({ language, onPick, disabled, variant = 'sheet' }) {
  const [custom, setCustom] = useState('');

  function pick(ml) {
    setCustom('');
    onPick(ml);
  }
  const customMl = parseInt(custom, 10);
  const customValid = customMl > 0 && customMl <= MAX_ML;
  const inline = variant === 'inline';

  return (
    <View style={{ gap: inline ? 8 : 18 }}>
      <View style={inline ? s.inlineRow : s.grid}>
        {WATER_PRESETS.map(p => (
          <TouchableOpacity
            key={p.ml}
            style={inline ? s.inlineBtn : s.chip}
            onPress={() => pick(p.ml)}
            disabled={disabled}
            activeOpacity={0.75}
            accessibilityRole="button"
          >
            {inline ? (
              <Text style={s.inlineBtnText}>+{p.ml}</Text>
            ) : (
              <>
                <Ionicons name="water" size={18} color="#0891B2" style={{ opacity: 0.7 + p.ml / 2500 }} />
                <Text style={s.chipMl}>{p.ml} ml</Text>
                <Text style={s.chipCups}>{p.cups} {t(language, p.cups === '1' ? 'nutrition.cup' : 'nutrition.cups')}</Text>
              </>
            )}
          </TouchableOpacity>
        ))}
      </View>
      <View style={s.customRow}>
        <TextInput
          style={[s.customInput, inline && s.customInputInline]}
          value={custom}
          onChangeText={setCustom}
          placeholder={t(language, 'nutrition.water_other_placeholder')}
          placeholderTextColor="#9CA3AF"
          keyboardType="number-pad"
          maxLength={5}
        />
        <TouchableOpacity
          style={[s.customBtn, inline && s.customBtnInline, !customValid && s.customBtnDisabled]}
          onPress={() => { if (customValid) pick(customMl); }}
          disabled={disabled || !customValid}
          activeOpacity={0.8}
          accessibilityRole="button"
        >
          <Text style={s.customBtnTxt}>+</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: {
    width: '30%', flexGrow: 1, alignItems: 'center', gap: 4,
    backgroundColor: '#F0FAFB', borderRadius: 16, paddingVertical: 14,
    borderWidth: 1.5, borderColor: '#BAE6FD',
  },
  chipMl: { fontSize: 15, fontWeight: '800', color: '#0891B2' },
  chipCups: { fontSize: 11, fontWeight: '600', color: '#64B5C8' },
  inlineRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  inlineBtn: {
    flexGrow: 1, minWidth: 56, backgroundColor: '#EFF6FF', borderRadius: 10,
    paddingVertical: 10, alignItems: 'center', borderWidth: 1, borderColor: '#BFDBFE',
  },
  inlineBtnText: { fontSize: 13, fontWeight: '700', color: '#2563EB' },
  customRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  customInput: {
    flex: 1, backgroundColor: '#F3F4F6', borderRadius: 14,
    paddingHorizontal: 16, paddingVertical: 13, fontSize: 16, fontWeight: '600', color: '#0E1B14',
    borderWidth: 1, borderColor: '#E5E7EB',
  },
  customInputInline: { paddingVertical: 9, fontSize: 14, borderRadius: 10 },
  customBtn: { width: 50, height: 50, borderRadius: 14, backgroundColor: '#0891B2', alignItems: 'center', justifyContent: 'center' },
  customBtnInline: { width: 40, height: 40, borderRadius: 10 },
  customBtnDisabled: { backgroundColor: '#BAE6FD' },
  customBtnTxt: { fontSize: 26, fontWeight: '300', color: '#FFF', lineHeight: 30 },
});
