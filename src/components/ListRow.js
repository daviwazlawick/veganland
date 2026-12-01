import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { font } from '../theme/type';
import { C } from '../theme/novaqi';

export default function ListRow({ icon, label, sub, value, onPress, danger, chevron = true, first }) {
  const color = danger ? C.danger : C.ink;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => [s.row, !first && s.rule, pressed && { opacity: 0.7 }]}
    >
      {icon ? <Ionicons name={icon} size={20} color={danger ? C.danger : C.muted} style={s.icon} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={[s.label, { color }]} numberOfLines={2}>{label}</Text>
        {sub ? <Text style={s.sub} numberOfLines={2}>{sub}</Text> : null}
      </View>
      {value ? <Text style={s.value} numberOfLines={1}>{value}</Text> : null}
      {onPress && chevron ? <Ionicons name="chevron-forward" size={18} color={C.muted} /> : null}
    </Pressable>
  );
}

export function ListGroup({ children, style }) {
  const kids = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={[s.group, style]}>
      {kids.map((k, i) => React.cloneElement(k, { first: i === 0, key: k.key ?? i }))}
    </View>
  );
}

const s = StyleSheet.create({
  group: { backgroundColor: C.card, borderRadius: 18, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 16 },
  rule: { borderTopWidth: 1, borderTopColor: C.rule },
  icon: { width: 24, textAlign: 'center' },
  label: { fontSize: 16, ...font('bodyBold') },
  sub: { fontSize: 13, color: C.muted, marginTop: 2, ...font('body') },
  value: { fontSize: 14, color: C.muted, maxWidth: '40%', ...font('body') },
});
