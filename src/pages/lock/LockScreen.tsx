import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import { Text } from '../../components/Text';
import { Button, Field, Load } from '../../components/screen/Screen';
import { useTheme } from '../../theme/ThemeProvider';
import { currentSession, signOut, useSession } from '../../auth/session';
import { unlockWithPin } from '../../auth/unlockWithPin';
import { api, message } from '../../services/accountApi';
import { lockGeneration, unlockApp } from '../../auth/appLock';
import { useLockStyles } from './LockScreen.styles';

export default function LockScreen() {
  const styles = useLockStyles();
  const { colors } = useTheme();
  const session = useSession();
  const status = api.usePinQuery(undefined, { refetchOnMountOrArgChange: true });
  const [savePin] = api.useSavePinMutation();
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [biometrics, setBiometrics] = useState(false);
  const pending = useRef(false);
  const autoAttempted = useRef(false);
  const userId = session?.user.id;
  useEffect(() => {
    let active = true;
    if (Platform.OS !== 'web') {
      import('expo-local-authentication').then(async auth => {
        const supported = await auth.hasHardwareAsync() && await auth.isEnrolledAsync();
        if (active) setBiometrics(supported);
      }).catch(() => {});
    }
    return () => { active = false; };
  }, []);
  const run = useCallback(async (method: 'pin' | 'setup' | 'biometric' | 'signout') => {
    if (pending.current) return;
    if ((method === 'pin' || method === 'setup') && !/^\d{6}$/.test(pin)) { setError('Enter your six-digit UPI PIN.'); return; }
    if (method === 'setup' && (!password || pin !== confirm)) { setError('Enter your account password and matching PINs to set up your UPI PIN.'); return; }
    pending.current = true;
    setBusy(true);
    setError('');
    const generation = lockGeneration();
    try {
      if (method === 'signout') await signOut();
      else if (method === 'pin') await unlockWithPin(pin);
      else if (method === 'setup') {
        await savePin({ currentPassword: password, newPin: pin, confirmPin: confirm }).unwrap();
        if (currentSession()?.user.id !== userId || lockGeneration() !== generation)
          throw new Error('Your session changed. Unlock with your new UPI PIN.');
        await unlockWithPin(pin);
      }
      else {
        const auth = await import('expo-local-authentication');
        const result = await auth.authenticateAsync({
          promptMessage: 'Unlock UPI Wallet', cancelLabel: 'Use UPI PIN',
          disableDeviceFallback: true, fallbackLabel: '', biometricsSecurityLevel: 'strong',
        });
        if (!result.success) {
          setError(result.error === 'lockout' ? 'Biometrics are locked. Use your UPI PIN.' : 'Biometric unlock was not completed. Try again or use your UPI PIN.');
        } else if (!userId || currentSession()?.user.id !== userId || !unlockApp(userId, generation)) {
          setError('Your session changed. Please try again.');
        }
      }
    } catch (e) { setError(e instanceof Error ? e.message : message(e)); }
    finally { setPin(''); setPassword(''); setConfirm(''); setBusy(false); pending.current = false; }
  }, [pin, password, confirm, savePin, userId]);

  useEffect(() => {
    const promptOnEntry = () => {
      if (Platform.OS === 'web' || AppState.currentState !== 'active' || !biometrics ||
          !userId || pending.current || autoAttempted.current) return;
      // A prompt can temporarily make iOS inactive. Only a real background
      // transition resets this flag, so cancelling does not open a prompt loop.
      autoAttempted.current = true;
      void run('biometric');
    };
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {
        autoAttempted.current = false;
        setPin('');
        setConfirm('');
        setPassword('');
      } else if (state === 'active') promptOnEntry();
    });
    promptOnEntry();
    return () => subscription.remove();
  }, [biometrics, busy, run, userId]);
  return <SafeAreaView style={styles.page}>
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={styles.panel}>
          <View style={styles.emblem}><Feather name="lock" size={32} color={colors.text} /></View>
          <Text accessibilityRole="header" style={styles.title}>Welcome back</Text>
          <Text style={styles.hint}>Unlock your wallet with your UPI PIN or biometrics.</Text>
          {status.data ? <>
            {!status.data.configured && <>
              <Text style={styles.hint}>Set up your UPI PIN once. Confirm your account password to create it; future unlocks only need your PIN or biometrics.</Text>
              <Field label="Account password for PIN setup" value={password} onChangeText={setPassword}
                secureTextEntry editable={!busy} autoComplete="current-password" />
            </>}
            <Field label={status.data.configured ? 'Six-digit UPI PIN' : 'New six-digit UPI PIN'} value={pin}
              onChangeText={value => setPin(value.replace(/\D/g, ''))} secureTextEntry editable={!busy}
              keyboardType="number-pad" maxLength={6} autoComplete="off"
              onSubmitEditing={() => { if (status.data?.configured) void run('pin'); }} />
            {!status.data.configured && <Field label="Confirm UPI PIN" value={confirm}
              onChangeText={value => setConfirm(value.replace(/\D/g, ''))} secureTextEntry editable={!busy}
              keyboardType="number-pad" maxLength={6} autoComplete="off" />}
            {status.data.locked && <Text style={styles.hint}>UPI PIN is temporarily locked. Use biometrics or try again after the lockout ends.</Text>}
            <Button label={busy ? 'Please wait...' : status.data.configured ? 'Unlock with UPI PIN' : 'Set PIN and unlock'}
              disabled={busy} onPress={() => { void run(status.data?.configured ? 'pin' : 'setup'); }} />
          </> : <Load failed={status.isError} retry={status.refetch} />}
          <Pressable accessibilityRole="button" accessibilityLabel="Unlock with biometrics"
            accessibilityState={{ disabled: busy || !biometrics }} disabled={busy || !biometrics}
            style={styles.biometric} onPress={() => { void run('biometric'); }}>
            <Feather name="shield" size={24} color={colors.text} />
            <Text style={styles.biometricText}>Use biometrics</Text>
          </Pressable>
          {!biometrics && <Text style={styles.hint}>{Platform.OS === 'web' ? 'Use your UPI PIN on web. Biometric unlock is available in the mobile app.' : 'Biometrics require a supported device with fingerprint or Face ID enrolled.'}</Text>}
          {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
          <Button label="Sign out / use another account" disabled={busy} onPress={() => { void run('signout'); }} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
