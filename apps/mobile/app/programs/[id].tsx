import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { deleteUserProgram, isUserProgram } from '../../src/core/ai/plans';
import { describeError } from '../../src/core/api/client';
import { getExercisesByIds, getProgram } from '../../src/core/training/catalog';
import {
  ACTIVE_PROGRAM_KEY,
  getActiveWorkoutId,
  getSetting,
  setSetting,
} from '../../src/core/training/workout';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, Row, Screen } from '../../src/ui/components';
import { DIFFICULTY_LABELS, formatSetTarget, GOAL_LABELS } from '../../src/ui/labels';
import { startProgramDay } from '../../src/ui/startProgramDay';
import { colors, t } from '../../src/ui/theme';

export default function ProgramDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const account = useAccount();
  const [error, setError] = useState<string | null>(null);
  const { data } = useLiveQuery(
    async (db) => {
      const program = await getProgram(db, id);
      if (!program) return null;
      const exercises = await getExercisesByIds(
        db,
        program.days.flatMap((d) => d.exercises.map((e) => e.exerciseId)),
      );
      return {
        program,
        exercises,
        isActive: (await getSetting(db, ACTIVE_PROGRAM_KEY)) === program.id,
        workoutRunning: (await getActiveWorkoutId(db)) !== null,
      };
    },
    [id],
  );

  if (!data)
    return (
      <Screen edges={['bottom']}>
        <Text style={t.bodySecondary}>Программа не найдена</Text>
      </Screen>
    );
  const { program } = data;

  const choose = async () => {
    await setSetting(account.store.db, ACTIVE_PROGRAM_KEY, data.isActive ? null : program.id);
    account.store.bus.emit('sync');
  };

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: program.name }} />
      <Text style={t.bodySecondary}>{program.description}</Text>
      <Text style={t.caption}>
        {program.daysPerWeek} дн./нед.
        {program.durationWeeks ? ` · ${program.durationWeeks} нед.` : ''}
        {program.level ? ` · ${DIFFICULTY_LABELS[program.level]}` : ''}
        {program.goalType ? ` · ${GOAL_LABELS[program.goalType]}` : ''}
      </Text>
      <Button
        kind={data.isActive ? 'secondary' : 'primary'}
        label={data.isActive ? 'Это моя программа · отменить' : 'Сделать моей программой'}
        onPress={() => void choose()}
      />
      {isUserProgram(program) ? (
        <Button
          kind="danger"
          label="Удалить программу"
          onPress={() =>
            Alert.alert('Удалить программу?', program.name, [
              { text: 'Отмена', style: 'cancel' },
              {
                text: 'Удалить',
                style: 'destructive',
                onPress: () => {
                  void (async () => {
                    try {
                      if (data.isActive)
                        await setSetting(account.store.db, ACTIVE_PROGRAM_KEY, null);
                      await deleteUserProgram(account.api, account.db, program.id);
                      account.store.bus.emit('sync');
                      router.back();
                    } catch (e) {
                      setError(describeError(e));
                    }
                  })();
                },
              },
            ])
          }
        />
      ) : null}
      <ErrorText>{error}</ErrorText>
      {program.days.map((day) => (
        <Card key={day.id} title={day.name}>
          {day.exercises.map((pe) => {
            const ex = data.exercises.get(pe.exerciseId);
            return (
              <Row
                key={pe.id}
                style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}
              >
                <Text
                  style={[t.body, { flex: 1, color: colors.textPrimary }]}
                  onPress={() => router.push(`/exercises/${pe.exerciseId}`)}
                >
                  {ex?.nameRu ?? pe.exerciseId}
                </Text>
                <Text style={t.caption}>
                  {pe.workingSets} × {formatSetTarget(ex?.tracking ?? 'reps', pe.repMin, pe.repMax)}
                </Text>
              </Row>
            );
          })}
          {!data.workoutRunning ? (
            <View style={{ marginTop: 4 }}>
              <Button
                kind="secondary"
                label="Начать этот день"
                onPress={() =>
                  void startProgramDay(account.actions, program, day).catch(() =>
                    setError('Не удалось начать тренировку'),
                  )
                }
              />
            </View>
          ) : null}
        </Card>
      ))}
    </Screen>
  );
}
