import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { font } from '../theme/type';
import { C } from '../theme/novaqi';
import { useTween } from '../v2/anim';

export default function DayRing({ value, max, of, size = 116, color = C.green }) {
  const k = useTween(Math.min(1, max ? value / max : 0), 900);
  const stroke = Math.round(size * 0.086);
  const r = (size - stroke) / 2 - 2;
  const c = 2 * Math.PI * r;
  const m = size / 2;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Circle cx={m} cy={m} r={r} stroke={C.rule} strokeWidth={stroke} fill="none" />
        <Circle cx={m} cy={m} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={`${c * k} ${c}`} transform={`rotate(-90 ${m} ${m})`} />
      </Svg>
      <Text style={s.num}>{Math.round(value)}</Text>
      {of ? <Text style={s.of}>{of} {max}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  num: { fontSize: 24, color: C.ink, ...font('display') },
  of: { fontSize: 12, color: C.muted, ...font('bodyBold') },
});
