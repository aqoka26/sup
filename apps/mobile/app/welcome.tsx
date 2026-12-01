import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { describeError } from '../src/core/api/client';
import { SITE_LINKS } from '../src/platform/config';
import { useApp } from '../src/state/AppProvider';
import { Button, ErrorText, Screen } from '../src/ui/components';
import { colors, spacing, t } from '../src/ui/theme';

export default function Welcome() {
  const { signInGuest } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const guest = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInGuest();
      router.replace('/');
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll={false} edges={['top', 'bottom']}>
      <View style={styles.hero}>
        <Text style={[t.label, { color: colors.primary }]}>VOLT FIT AI</Text>
        <Text style={t.h1}>Тренировки, питание и прогресс — в одном месте</Text>
        <Text style={t.bodySecondary}>
          Данные сохраняются на телефоне и работают без интернета. Аккаунт нужен, чтобы не потерять
          их при смене устройства.
        </Text>
      </View>
      <View style={styles.actions}>
        <ErrorText>{error}</ErrorText>
        <Button label="Начать без регистрации" onPress={() => void guest()} loading={busy} />
        <Button
          label="Войти или создать аккаунт"
          kind="secondary"
          onPress={() => router.push('/auth/email')}
          disabled={busy}
        />
        <Text style={t.caption}>
          Продолжая, ты принимаешь{' '}
          <Text
            accessibilityRole="link"
            style={styles.link}
            onPress={() => void Linking.openURL(SITE_LINKS.terms)}
          >
            условия использования
          </Text>{' '}
          и{' '}
          <Text
            accessibilityRole="link"
            style={styles.link}
            onPress={() => void Linking.openURL(SITE_LINKS.privacy)}
          >
            политику конфиденциальности
          </Text>
          . Рекомендации приложения не заменяют консультацию врача. Для первого входа нужен
          интернет.
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { flex: 1, justifyContent: 'center', gap: spacing.md },
  actions: { gap: spacing.sm },
  link: { color: colors.primary, textDecorationLine: 'underline' },
});
