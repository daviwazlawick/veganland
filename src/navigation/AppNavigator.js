import React, { useState } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Text, View, ActivityIndicator, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { font } from '../theme/type';

import { useAuth } from '../context/AuthContext';
import { useApp } from '../context/AppContext';
import { Colors } from '../constants/colors';
import Brand, { BrandFonts } from '../brand';
import { navigationRef } from './navigationRef';
import { useTourTarget, useWalkthrough } from '../v2/Walkthrough';
import AddSheet from '../components/AddSheet';
import { logFunnelEvent } from '../services/funnelService';

const isNovaQI = Brand.id === 'novaqi';

import LoginScreen from '../screens/LoginScreen';
import RegisterScreen from '../screens/RegisterScreen';
import WelcomeScreen from '../screens/WelcomeScreen';
import ProfileSetupScreen from '../screens/ProfileSetupScreen';
import HomeScreen from '../screens/HomeScreen';
import ScanScreen from '../screens/ScanScreen';
import ResultScreen from '../screens/ResultScreen';
import ProfileScreen from '../screens/ProfileScreen';
import EditPersonalScreen from '../screens/EditPersonalScreen';
import ForgotPasswordScreen from '../screens/ForgotPasswordScreen';
import PaywallScreen from '../screens/PaywallScreen';
import DeleteAccountScreen from '../screens/DeleteAccountScreen';
import DisclaimerScreen from '../screens/DisclaimerScreen';
import ReferralScreen from '../screens/ReferralScreen';
import ReportProductScreen from '../screens/ReportProductScreen';
import NutritionGoalsScreen from '../screens/NutritionGoalsScreen';
import NutritionDashboardScreen from '../screens/NutritionDashboardScreen';
import PlateAnalysisScreen from '../screens/PlateAnalysisScreen';
import ExerciseLogScreen from '../screens/ExerciseLogScreen';
import HistoryScreen from '../screens/HistoryScreen';
import { t } from '../i18n';
import OnboardingV2Screen from '../v2/OnboardingV2Screen';
import DietPlanScreen from '../v2/DietPlanScreen';
import WorkoutScreen from '../v2/WorkoutScreen';
import PlanScreen from '../v2/PlanScreen';
import ProgressScreen from '../screens/ProgressScreen';
import MeScreen from '../screens/MeScreen';
import TodayScreen from '../screens/TodayScreen';
import WalkthroughV2 from '../v2/WalkthroughV2';
import { s2 } from '../v2/strings';
import { PremiumIcon } from '../components/ui';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();
export { navigationRef };

const TABS = {
  Home:     { icon: 'home' },
  Plan:     { icon: 'restaurant' },
  Workout:  { icon: 'barbell' },
  Progress: { icon: 'stats-chart' },
  Profile:  { icon: 'person' },
};

function TabIcon({ name, focused }) {
  const base = TABS[name].icon;
  return (
    <Ionicons
      name={focused ? base : `${base}-outline`}
      size={23}
      color={focused ? Colors.text : Colors.textMuted}
    />
  );
}

// Aba do meio: não é tela, é o atalho fixo pro Scan (a ação principal do app).
function ScanTabButton({ onPress, label, icon = 'scan-outline' }) {
  const tour = useTourTarget('home.scan');
  return (
    <View ref={tour.ref} onLayout={tour.measure} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <TouchableOpacity
        onPress={onPress}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={{
          width: 56, height: 44, borderRadius: 14,
          backgroundColor: Colors.forest || Colors.primaryDark,
          alignItems: 'center', justifyContent: 'center',
        }}
      >
        <Ionicons name={icon} size={icon === 'add' ? 30 : 24} color={Colors.white} />
      </TouchableOpacity>
    </View>
  );
}

function EmptyTab() { return null; }

function MainTabs() {
  const { language } = useApp();
  const insets = useSafeAreaInsets();
  const [addOpen, setAddOpen] = useState(false);
  const { arm } = useWalkthrough();
  React.useEffect(() => { arm(); }, [arm]);
  return (
    <>
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: Colors.text,
        tabBarInactiveTintColor: Colors.textMuted,
        tabBarStyle: {
          backgroundColor: Colors.card,
          borderTopWidth: 1,
          borderTopColor: Colors.rule || Colors.border,
          height: 68 + insets.bottom,
          paddingTop: 6,
          paddingBottom: Math.max(insets.bottom, 8),
          elevation: 0,
          shadowOpacity: 0,
        },
        tabBarLabelStyle: { fontSize: 11, ...font('bodyBold') },
        tabBarIcon: ({ focused }) => TABS[route.name] ? <TabIcon name={route.name} focused={focused} /> : null,
      })}
    >
      <Tab.Screen
        name="Home"
        component={isNovaQI ? TodayScreen : HomeScreen}
        options={{ tabBarLabel: t(language, isNovaQI ? 'nav.today' : 'home.tab_home') }}
      />
      <Tab.Screen
        name="Plan"
        component={isNovaQI ? PlanScreen : DietPlanScreen}
        options={{ tabBarLabel: isNovaQI ? t(language, 'nav.plan') : s2(language).tabs.diet }}
      />
      <Tab.Screen
        name="ScanTab"
        component={EmptyTab}
        listeners={({ navigation }) => ({
          tabPress: (e) => {
            e.preventDefault();
            if (isNovaQI) { logFunnelEvent('add_sheet_open'); setAddOpen(true); } else navigation.navigate('Scan');
          },
        })}
        options={{
          tabBarLabel: () => null,
          tabBarButton: (props) => (
            <ScanTabButton onPress={props.onPress} label={t(language, isNovaQI ? 'add_sheet.title' : 'nutrition.plate_scan_btn')} icon={isNovaQI ? 'add' : 'scan-outline'} />
          ),
        }}
      />
      {isNovaQI && (
        <Tab.Screen
          name="Progress"
          component={ProgressScreen}
          options={{ tabBarLabel: t(language, 'nav.progress') }}
        />
      )}
      {!isNovaQI && (
        <Tab.Screen
          name="Workout"
          component={WorkoutScreen}
          options={{ tabBarLabel: s2(language).tabs.workout }}
        />
      )}
      <Tab.Screen
        name="Profile"
        component={isNovaQI ? MeScreen : ProfileScreen}
        options={{ tabBarLabel: t(language, isNovaQI ? 'nav.me' : 'home.tab_profile') }}
      />
    </Tab.Navigator>
    {isNovaQI ? <AddSheet visible={addOpen} onClose={() => setAddOpen(false)} /> : null}
    </>
  );
}

const linking = {
  prefixes: [],
  config: {
    screens: {
      Login: '',
      Register: '',
      Welcome: '',
      ForgotPassword: '',
      Disclaimer: '',
      ProfileSetup: '',
      Main: '',
      Scan: '',
      Result: '',
      EditPersonal: '',
      Paywall: '',
      DeleteAccount: 'delete',
    },
  },
};

export default function AppNavigator() {
  const { token, user, hasLaunchedBefore, isLoaded: authLoaded, demoDone } = useAuth();
  const { isLoaded: appLoaded, isProfileLoaded, profile, disclaimerAccepted } = useApp();

  // Null user (post-lock signup sem plano):
  //   - Walkthrough ainda não terminou → Walkthrough (demo hands-on pre-paywall).
  //   - Walkthrough terminou → Paywall no cold start.
  // Legacy users (user_type absent ou qualquer tier) seguem para Main.
  const nullTier = user?.user_type === null;
  const onboardingScanAvailable = false; // legacy gate removido; variável mantida para initialParams
  const profileInitialRoute = nullTier
    ? (demoDone ? 'Paywall' : 'Main')
    : 'Main';

  if (!authLoaded || !appLoaded || (token && !isProfileLoaded)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.primary }}>
        <ActivityIndicator color={Colors.white} size="large" />
      </View>
    );
  }

  const initialRouteName =
    !token ? (hasLaunchedBefore ? 'Login' : 'Welcome') :
    !disclaimerAccepted ? 'Disclaimer' :
    !profile ? 'OnboardingV2' :
    profileInitialRoute;

  return (
    <NavigationContainer ref={navigationRef} linking={linking}>
      <Stack.Navigator screenOptions={{ headerShown: false }} initialRouteName={initialRouteName}>
        {!token ? (
          <>
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="Register" component={RegisterScreen} />
            <Stack.Screen name="Welcome" component={WelcomeScreen} />
            <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
          </>
        ) : !disclaimerAccepted ? (
          <>
            <Stack.Screen name="Disclaimer" component={DisclaimerScreen} />
          </>
        ) : !profile ? (
          <>
            <Stack.Screen name="OnboardingV2" component={OnboardingV2Screen} />
            <Stack.Screen name="ProfileSetup" component={ProfileSetupScreen} />
            <Stack.Screen name="Main" component={MainTabs} />
            <Stack.Screen name="Scan" component={ScanScreen} options={{ presentation: 'fullScreenModal' }} />
            <Stack.Screen name="Result" component={ResultScreen} />
            <Stack.Screen name="EditPersonal" component={EditPersonalScreen} />
            <Stack.Screen name="Paywall" component={PaywallScreen} />
            <Stack.Screen name="Walkthrough" component={WalkthroughV2} options={{ gestureEnabled: false }} />
            <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} />
            <Stack.Screen name="Referral" component={ReferralScreen} />
            <Stack.Screen name="NutritionGoals" component={NutritionGoalsScreen} />
            <Stack.Screen name="NutritionDashboard" component={NutritionDashboardScreen} />
            <Stack.Screen name="PlateAnalysis" component={PlateAnalysisScreen} />
            <Stack.Screen name="ExerciseLog" component={ExerciseLogScreen} />
            <Stack.Screen name="ReportProduct" component={ReportProductScreen} />
            <Stack.Screen name="Diary" component={NutritionDashboardScreen} />
            <Stack.Screen name="History" component={HistoryScreen} />
          </>
        ) : (
          <>
            <Stack.Screen name="Main" component={MainTabs} />
            <Stack.Screen
              name="Scan"
              component={ScanScreen}
              options={{ presentation: 'fullScreenModal' }}
              initialParams={onboardingScanAvailable ? { onboarding: true } : undefined}
            />
            <Stack.Screen name="Result" component={ResultScreen} />
            <Stack.Screen name="ProfileSetup" component={ProfileSetupScreen} />
            <Stack.Screen name="EditPersonal" component={EditPersonalScreen} />
            <Stack.Screen name="Paywall" component={PaywallScreen} initialParams={{ currentPlan: 'free' }} />
            <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} />
            <Stack.Screen name="Referral" component={ReferralScreen} />
            <Stack.Screen name="NutritionGoals" component={NutritionGoalsScreen} />
            <Stack.Screen name="NutritionDashboard" component={NutritionDashboardScreen} />
            <Stack.Screen name="PlateAnalysis" component={PlateAnalysisScreen} />
            <Stack.Screen name="ExerciseLog" component={ExerciseLogScreen} />
            <Stack.Screen name="ReportProduct" component={ReportProductScreen} />
            <Stack.Screen name="Diary" component={NutritionDashboardScreen} />
            <Stack.Screen name="History" component={HistoryScreen} />
            <Stack.Screen name="OnboardingV2" component={OnboardingV2Screen} />
            <Stack.Screen name="Walkthrough" component={WalkthroughV2} options={{ gestureEnabled: false }} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
