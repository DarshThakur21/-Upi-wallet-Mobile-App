import { ThemeProvider, useTheme } from '../theme/ThemeProvider';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Provider } from 'react-redux';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { lockApp, unlockedAccount, useUnlockedAccount } from '../auth/appLock';
import { store, walletApi } from '../store/wallet';
import { useSession } from '../auth/session';

export default function Layout() {
  return <ThemeProvider><AppLayout /></ThemeProvider>;
}

function AppLayout() {
  const { colors, mode } = useTheme();
  const session = useSession();
  const unlockedUser = useUnlockedAccount();
  const unlocked = !!session && unlockedUser === session.user.id;
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background' || (state === 'inactive' && unlockedAccount())) lockApp();
    });
    const hide = () => { if (document.visibilityState === 'hidden') lockApp(); };
    if (Platform.OS === 'web') document.addEventListener('visibilitychange', hide);
    return () => {
      subscription.remove();
      if (Platform.OS === 'web') document.removeEventListener('visibilitychange', hide);
    };
  }, []);
  useEffect(() => {
    if (!session) store.dispatch(walletApi.util.resetApiState());
  }, [session]);
  return (
    <Provider store={store}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        <Stack.Screen name="index" />
        <Stack.Protected guard={!!session && !unlocked}>
          <Stack.Screen name="lock" options={{ gestureEnabled: false, animation: 'none' }} />
        </Stack.Protected>
        <Stack.Protected guard={unlocked}>
          <Stack.Screen name="activity" />
          <Stack.Screen name="wallets" />
          <Stack.Screen name="payment" />
          <Stack.Screen name="receipt" />
          <Stack.Screen name="profile" />
          <Stack.Screen name="qr" />
          <Stack.Screen name="offline-qr" />
          <Stack.Screen name="inbox" />
        </Stack.Protected>
      </Stack>
    </Provider>
  );
}
