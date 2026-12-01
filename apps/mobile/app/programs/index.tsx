import { recommendPrograms } from '@volt/calculations';
import { router } from 'expo-router';
import { Text } from 'react-native';
import { getProfile } from '../../src/core/data/queries';
import { listPrograms } from '../../src/core/training/catalog';
import { useLiveQuery } from '../../src/state/AppProvider';
import { isUserProgram } from '../../src/core/ai/plans';
import { Button, Card, Screen } from '../../src/ui/components';
import { DIFFICULTY_LABELS, GOAL_LABELS, MATCH_REASON_TEXT } from '../../src/ui/labels';
import { colors, t } from '../../src/ui/theme';

export default function Programs() {
  const { data } = useLiveQuery(async (db) => {
    const profile = await getProfile(db);
    return recommendPrograms(await listPrograms(db), {
      location: profile?.trainingLocation ?? null,
      daysPerWeek: profile?.trainingDaysPerWeek ?? null,
      experience: profile?.experienceLevel ?? null,
      goal: null,
    });
  }, []);
  return (
    <Screen edges={['bottom']}>
      <Button label="Составить программу с ИИ" onPress={() => router.push('/programs/generate')} />
      <Text style={t.caption}>Сверху — программы, которые лучше подходят по анкете.</Text>
      {data?.map((m) => (
        <Card
          key={m.program.id}
          title={m.program.name}
          right={isUserProgram(m.program) ? <Text style={t.caption}>Моя</Text> : undefined}
        >
          <Text style={t.bodySecondary}>{m.program.description}</Text>
          <Text style={t.caption}>
            {m.program.daysPerWeek} дн./нед.
            {m.program.level ? ` · ${DIFFICULTY_LABELS[m.program.level]}` : ''}
            {m.program.goalType ? ` · ${GOAL_LABELS[m.program.goalType]}` : ''}
          </Text>
          <Text style={t.caption}>{m.reasons.map((r) => MATCH_REASON_TEXT[r]).join(', ')}</Text>
          <Text
            accessibilityRole="link"
            style={[t.bodyStrong, { color: colors.primary }]}
            onPress={() => router.push(`/programs/${m.program.id}`)}
          >
            Подробнее
          </Text>
        </Card>
      ))}
    </Screen>
  );
}
