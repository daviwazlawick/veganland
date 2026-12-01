// Tour de dicas sobre o app real (null-tier, depois do plano gerado): destaca o dia e o botão +,
// passa pelas abas e termina no Paywall. Cada passo gera evento de funil; concluir ou saltar
// marca o demo como feito (completeDemo).
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, Dimensions } from 'react-native';
import { font } from '../theme/type';
import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { logFunnelEvent } from '../services/funnelService';
import { s2 } from './strings';
import { navigationRef } from '../navigation/navigationRef';

const WalkthroughContext = createContext(null);

// kind: modal (cartão central) | spot (aponta para um alvo) | card (cartão central numa aba)
const STEPS = [
  { id: 'welcome',  kind: 'modal', route: 'Home' },
  { id: 'pill',     kind: 'spot', target: 'home.pill', place: 'below', route: 'Home' },
  { id: 'scan',     kind: 'spot', target: 'home.scan', place: 'above', route: 'Home' },
  { id: 'try_scan', kind: 'try', route: 'Home', go: ['Scan', { fromWalkthroughStep: 2 }] },
  { id: 'try_plate', kind: 'try', route: 'Home', go: ['PlateAnalysis', { fromWalkthroughStep: 3 }], sample: ['PlateAnalysis', { fromWalkthroughStep: 3, useSample: true }] },
  { id: 'plan',     kind: 'card', route: 'Plan', params: { tab: 'diet' } },
  { id: 'workout',  kind: 'card', route: 'Plan', params: { tab: 'workout' } },
  { id: 'progress', kind: 'card', route: 'Progress' },
  { id: 'me',       kind: 'card', route: 'Profile' },
];

export function WalkthroughProvider({ children }) {
  const { token, user, demoDone, completeDemo } = useAuth();
  const { disclaimerAccepted, profile } = useApp();
  const eligible = !!token && user?.user_type === null && !demoDone && !!disclaimerAccepted && !!profile;
  const [armed, setArmed] = useState(false);
  const [stepIdx, setStepIdx] = useState(-1);
  const [targets, setTargets] = useState({});
  const [paused, setPaused] = useState(false); // durante um passo prático o overlay some e a pessoa usa o app

  const register = useCallback((name, layout) => {
    if (layout) setTargets(prev => ({ ...prev, [name]: layout }));
  }, []);
  const unregister = useCallback(name => {
    setTargets(prev => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }, []);
  const arm = useCallback(() => setArmed(true), []);

  // Se a pessoa sair do passo prático por outro caminho (voltar do sistema), o tour reaparece.
  useEffect(() => {
    if (!paused) return;
    const unsub = navigationRef.addListener?.('state', () => {
      const r = navigationRef.getCurrentRoute?.()?.name;
      if (['Home', 'Plan', 'Progress', 'Profile'].includes(r)) setPaused(false);
    });
    return () => { try { unsub?.(); } catch {} };
  }, [paused]);

  // Arranca depois de a Main estar montada; pequeno atraso para o layout assentar.
  useEffect(() => {
    if (armed && eligible && stepIdx === -1) {
      const timer = setTimeout(() => setStepIdx(0), 800);
      return () => clearTimeout(timer);
    }
    if (!eligible && stepIdx >= 0) setStepIdx(-1);
  }, [armed, eligible, stepIdx]);

  // Cada passo leva à aba certa e regista que foi mostrado.
  useEffect(() => {
    if (stepIdx < 0 || stepIdx >= STEPS.length) return;
    const s = STEPS[stepIdx];
    logFunnelEvent('walkthrough_step_shown', { step: stepIdx + 1, id: s.id }, token);
    try { navigationRef.navigate('Main', { screen: s.route, params: s.params }); } catch {}
  }, [stepIdx]);

  const finish = useCallback((completed) => {
    setStepIdx(-1);
    try { completeDemo?.(); } catch {}
    try { navigationRef.navigate('Paywall', { source: completed ? 'walkthrough_done' : 'demo_skip', currentPlan: 'free' }); } catch {}
  }, [completeDemo]);

  const next = useCallback(() => {
    if (stepIdx < 0) return;
    logFunnelEvent('walkthrough_step_completed', { step: stepIdx + 1, id: STEPS[stepIdx].id }, token);
    if (stepIdx + 1 >= STEPS.length) finish(true);
    else setStepIdx(stepIdx + 1);
  }, [stepIdx, token, finish]);

  const tryIt = useCallback((target) => {
    if (stepIdx < 0 || !target) return;
    logFunnelEvent('walkthrough_try_launched', { step: stepIdx + 1, id: STEPS[stepIdx].id, sample: !!target[1]?.useSample }, token);
    setPaused(true);
    try { navigationRef.navigate(target[0], target[1]); } catch { setPaused(false); }
  }, [stepIdx, token]);

  // Chamado pelas telas do passo prático quando a pessoa termina ou fecha: conta como passo feito.
  const resume = useCallback(() => {
    setPaused(false);
    next();
  }, [next]);

  const skip = useCallback(() => {
    if (stepIdx >= 0) logFunnelEvent('walkthrough_abandoned', { step: stepIdx + 1, id: STEPS[stepIdx]?.id }, token);
    finish(false);
  }, [stepIdx, token, finish]);

  return (
    <WalkthroughContext.Provider value={{ stepIdx, targets, paused, register, unregister, arm, next, skip, tryIt, resume }}>
      {children}
    </WalkthroughContext.Provider>
  );
}

export function useWalkthrough() {
  const ctx = useContext(WalkthroughContext);
  if (!ctx) return { stepIdx: -1, targets: {}, paused: false, register: () => {}, unregister: () => {}, arm: () => {}, next: () => {}, skip: () => {}, tryIt: () => {}, resume: () => {} };
  return ctx;
}

// Registra um alvo (ref + medida) para o tour poder destacá-lo.
export function useTourTarget(name) {
  const ref = useRef(null);
  const { register, unregister, stepIdx } = useWalkthrough();
  const measure = useCallback(() => {
    if (!ref.current || typeof ref.current.measureInWindow !== 'function') return;
    ref.current.measureInWindow((x, y, w, h) => {
      if (Number.isFinite(x) && Number.isFinite(y) && w > 0 && h > 0) register(name, { x, y, w, h });
    });
  }, [name, register]);
  useEffect(() => { if (stepIdx >= 0) { measure(); const t = setTimeout(measure, 400); return () => clearTimeout(t); } }, [stepIdx, measure]);
  useEffect(() => () => unregister(name), [name, unregister]);
  return { ref, measure };
}

export function WalkthroughOverlay() {
  const { stepIdx, targets, paused, next, skip, tryIt } = useWalkthrough();
  const { language } = useApp();
  if (stepIdx < 0 || stepIdx >= STEPS.length || paused) return null;
  const T = s2(language).tour;
  const step = STEPS[stepIdx];
  const tr = T[step.id] || { title: '', body: '' };
  const last = stepIdx === STEPS.length - 1;
  const isTry = step.kind === 'try';
  const nextLabel = step.kind === 'modal' ? T.start : last ? T.done : T.next;
  const progress = `${stepIdx + 1}/${STEPS.length}`;
  const { width: W, height: H } = Dimensions.get('window');
  const tgt = step.kind === 'spot' ? targets[step.target] : null;

  if (!tgt) {
    return (
      <View style={st.full} pointerEvents="auto">
        <View style={st.scrim} />
        <View style={st.modalWrap} pointerEvents="box-none">
          <View style={st.modalCard}>
            <Text style={st.progress}>{progress}</Text>
            <Text style={st.modalTitle}>{tr.title}</Text>
            {tr.body ? <Text style={st.modalBody}>{tr.body}</Text> : null}
            <Pressable onPress={isTry ? () => tryIt(step.go) : next} accessibilityRole="button" style={({ pressed }) => [st.cta, { transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
              <Text style={st.ctaText}>{isTry ? T.try : nextLabel}</Text>
            </Pressable>
            {step.sample ? (
              <Pressable onPress={() => tryIt(step.sample)} accessibilityRole="button" style={st.skip}><Text style={st.skipText}>{T.sample}</Text></Pressable>
            ) : null}
            {isTry ? (
              <Pressable onPress={next} accessibilityRole="button" style={st.skip}><Text style={st.skipText}>{T.next}</Text></Pressable>
            ) : null}
            <Pressable onPress={skip} accessibilityRole="button" style={st.skip}><Text style={st.skipText}>{T.skip}</Text></Pressable>
          </View>
        </View>
      </View>
    );
  }

  const pad = 8;
  const hx = Math.max(0, tgt.x - pad);
  const hy = Math.max(0, tgt.y - pad);
  const hw = Math.min(W - hx, tgt.w + pad * 2);
  const hh = Math.min(H - hy, tgt.h + pad * 2);
  const below = step.place === 'below';
  const calloutTop = below ? Math.min(H - 220, hy + hh + 16) : Math.max(16, hy - 200);

  return (
    <View style={st.full} pointerEvents="box-none">
      <Pressable style={[st.rect, { left: 0, top: 0, width: W, height: hy }]} />
      <Pressable style={[st.rect, { left: 0, top: hy + hh, width: W, height: Math.max(0, H - (hy + hh)) }]} />
      <Pressable style={[st.rect, { left: 0, top: hy, width: hx, height: hh }]} />
      <Pressable style={[st.rect, { left: hx + hw, top: hy, width: Math.max(0, W - (hx + hw)), height: hh }]} />
      {/* Tocar no destaque avança o tour em vez de acionar o elemento por baixo. */}
      <Pressable onPress={next} accessibilityRole="button" accessibilityLabel={tr.title} style={{ position: 'absolute', left: hx, top: hy, width: hw, height: hh }} />
      <View pointerEvents="none" style={[st.ring, { left: hx, top: hy, width: hw, height: hh }]} />
      <View pointerEvents="box-none" style={[st.calloutWrap, { top: calloutTop }]}>
        <View style={st.callout}>
          <Text style={st.progressLeft}>{progress}</Text>
          <Text style={st.calloutTitle}>{tr.title}</Text>
          {tr.body ? <Text style={st.calloutBody}>{tr.body}</Text> : null}
          <View style={st.calloutRow}>
            <Pressable onPress={skip} accessibilityRole="button" style={st.ghostBtn}><Text style={st.ghostBtnText}>{T.skip}</Text></Pressable>
            <Pressable onPress={next} accessibilityRole="button" style={({ pressed }) => [st.nextBtn, { transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
              <Text style={st.nextBtnText}>{nextLabel}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  full: { ...StyleSheet.absoluteFillObject, zIndex: 9999, elevation: 9999 },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.70)' },
  rect: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.70)' },
  ring: { position: 'absolute', borderWidth: 3, borderColor: '#16A75A', borderRadius: 14, backgroundColor: 'transparent' },
  calloutWrap: { position: 'absolute', left: 20, right: 20, alignItems: 'center' },
  callout: { backgroundColor: '#FFFFFF', borderRadius: 18, padding: 18, width: '100%', maxWidth: 420, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 12 },
  calloutTitle: { fontSize: 16, color: '#0E1B14', ...font('bold') },
  calloutBody: { fontSize: 14, color: '#5F6E66', marginTop: 6, lineHeight: 20, ...font('body') },
  calloutRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 },
  ghostBtn: { paddingHorizontal: 12, paddingVertical: 8 },
  ghostBtnText: { fontSize: 13, color: '#5F6E66', ...font('bold') },
  nextBtn: { backgroundColor: '#16A75A', paddingHorizontal: 20, paddingVertical: 10, borderRadius: 12 },
  nextBtnText: { fontSize: 14, color: '#FFFFFF', ...font('bold') },
  progress: { fontSize: 12, color: '#5F6E66', marginBottom: 8, ...font('bold') },
  progressLeft: { fontSize: 12, color: '#5F6E66', marginBottom: 4, ...font('bold') },
  modalWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
  modalCard: { backgroundColor: '#FFFFFF', borderRadius: 24, padding: 28, width: '100%', maxWidth: 360, alignItems: 'center' },
  modalTitle: { fontSize: 22, color: '#0E1B14', textAlign: 'center', ...font('heading') },
  modalBody: { fontSize: 15, color: '#5F6E66', textAlign: 'center', marginTop: 10, lineHeight: 22, ...font('body') },
  cta: { backgroundColor: '#16A75A', paddingVertical: 14, paddingHorizontal: 28, borderRadius: 14, marginTop: 20, width: '100%', alignItems: 'center' },
  ctaText: { fontSize: 15, color: '#FFFFFF', ...font('bold') },
  skip: { marginTop: 12, padding: 8 },
  skipText: { fontSize: 13, color: '#5F6E66', ...font('bold') },
});
