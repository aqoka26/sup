import { Redirect } from 'expo-router';
import { Text, View } from 'react-native';
import { getProfile } from '../src/core/data/queries';
import { useApp, useLiveQuery } from '../src/state/AppProvider';
import { Button, Loading, Screen } from '../src/ui/components';
import { t } from '../src/ui/theme';

/** Точка входа: выбирает экран по состоянию сессии и профиля. */
export default function Index() {
  const { phase, retryOpen, signOut } = useApp();
  const profile = useLiveQuery((db) => getProfile(db), []);

  if (phase.kind === 'booting' || phase.kind === 'opening') return <Loading />;
  if (phase.kind === 'signed_out') return <Redirect href="/welcome" />;
  if (phase.kind === 'needs_network') {
    return (
      <Screen>
        <View style={{ gap: 16, marginTop: 48 }}>
          <Text style={t.h2}>Нужен интернет</Text>
          <Text style={t.bodySecondary}>{phase.message}</Text>
          <Button label="Попробовать снова" onPress={() => void retryOpen()} />
          <Button label="Выйти" kind="ghost" onPress={() => void signOut()} />
        </View>
      </Screen>
    );
  }
  if (profile.data === undefined) return <Loading />;
  if (!profile.data?.onboardingCompletedAt) return <Redirect href="/onboarding" />;
  return <Redirect href="/(tabs)" />;
}
