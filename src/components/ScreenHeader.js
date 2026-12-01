import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { font } from '../theme/type';
import { C } from '../theme/novaqi';

export default function ScreenHeader({ title, onBack, right, style }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.row, { paddingTop: insets.top + 8 }, style]}>
      {onBack ? (
        <Pressable onPress={onBack} hitSlop={10} accessibilityRole="button" style={s.side}>
          <Ionicons name="chevron-back" size={26} color={C.ink} />
        </Pressable>
      ) : <View style={s.side} />}
      <Text style={s.title} numberOfLines={1}>{title}</Text>
      <View style={[s.side, { alignItems: 'flex-end' }]}>{right || null}</View>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingBottom: 10, backgroundColor: C.bg },
  side: { width: 44, minHeight: 32, justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 18, color: C.ink, ...font('heading') },
});
