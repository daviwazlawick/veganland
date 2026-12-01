import React from 'react';
import { View, Text, Modal, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { font } from '../theme/type';
import { C } from '../theme/novaqi';

export default function BottomSheet({ visible, onClose, title, children }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose}>
        <View style={[s.sheet, { paddingBottom: 20 + insets.bottom }]} onStartShouldSetResponder={() => true}>
          <View style={s.handle} />
          {title ? <Text style={s.title}>{title}</Text> : null}
          {children}
        </View>
      </Pressable>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 18, paddingTop: 12, gap: 14, maxHeight: '90%', width: '100%', maxWidth: 720, alignSelf: 'center' },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: C.rule, alignSelf: 'center', marginBottom: 2 },
  title: { fontSize: 19, color: C.ink, ...font('heading') },
});
