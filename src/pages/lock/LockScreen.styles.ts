import { StyleSheet } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { radius, typography } from '../../theme/tokens';

export function useLockStyles() {
  const { colors } = useTheme();
  return StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.background },
    content: { flexGrow: 1, justifyContent: 'center', padding: 24 },
    panel: { width: '100%', maxWidth: 420, alignSelf: 'center', gap: 20 },
    emblem: { width: 72, height: 72, borderRadius: radius.card, backgroundColor: colors.lavender, alignItems: 'center', justifyContent: 'center' },
    title: { ...typography.screen, color: colors.text },
    hint: { ...typography.body, color: colors.muted },
    error: { ...typography.body, color: colors.error },
    biometric: { minHeight: 56, borderRadius: radius.input, padding: 16, flexDirection: 'row', gap: 12, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.lavender },
    biometricText: { ...typography.card, color: colors.text },
  });
}
