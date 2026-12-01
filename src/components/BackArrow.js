import React from 'react';
import { Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Brand from '../brand';

// NovaQI usa o ícone; o VeganLand mantém a seta de texto original.
export default function BackArrow({ textStyle }) {
  if (Brand.id === 'novaqi') {
    return <Ionicons name="chevron-back" size={24} color={StyleSheet.flatten(textStyle)?.color || '#17221B'} />;
  }
  return <Text style={textStyle}>←</Text>;
}
