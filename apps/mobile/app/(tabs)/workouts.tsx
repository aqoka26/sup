import { formatDuration, recommendPrograms } from '@volt/calculations';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { getProfile } from '../../src/core/data/queries';
import { getProgram, hasCatalog, listPrograms } from '../../src/core/training/catalog';
import {
  ACTIVE_PROGRAM_KEY,
  getActiveWorkoutId,
  getSetting,
  listWorkoutHistory,
  nextDayOf,
} from '../../src/core/training/workout';
import { useAccount, useApp, useLiveQuery } from '../../src/state/AppProvider';
import { ActiveWorkoutBanner } from '../../src/ui/ActiveWorkoutBanner';
import { Button, Card, ErrorText, Row, Screen } from '../../src/ui/components';
import { MATCH_REASON_TEXT } from '../../src/ui/labels';
import { startProgramDay } from '../../src/ui/startProgramDay';
import { t } from '../../src/ui/theme';

const dateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });

export default function Workouts() {
  const account = useAccount();
  const { syncNow, syncing } = useApp();
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const { data } = useLiveQuery(async (db) => {
    const [profile, programs, activeProgramId, history, activeWorkout, catalogReady] =
      await Promise.all([
        getProfile(db),
        listPrograms(db),
        getSetting(db, ACTIVE_PROGRAM_KEY),
        listWorkoutHistory(db, 10),
        getActiveWorkoutId(db),
        hasCatalog(db),
      ]);
    const activeProgram = activeProgramId ? await getProgram(db, activeProgramId) : null;
    const nextDay = activeProgram ? await nextDayOf(db, activeProgram) : null;
    const recommended = recommendPrograms(programs, {
      location: profile?.trainingLocation ?? null,
      daysPerWeek: profile?.trainingDaysPerWeek ?? null,
      experience: profile?.experienceLevel ?? null,
      goal: null,
    }).slice(0, 3);
    return { activeProgram, nextDay, recommended, history, activeWorkout, catalogReady };
  }, []);

  const start = async () => {
    if (!data?.activeProgram || !data.nextDay) return;
    setStarting(true);
    setError(null);
    try {
      await startProgramDay(account.actions, data.activeProgram, data.nextDay);
    } catch (e) {
      setError(
        e instanceof Error && e.message === 'ACTIVE_WORKOUT_EXISTS'
          ? 'Сначала заверши текущую тренировку'
          : 'Не удалось начать тренировку',
      );
    } finally {
      setStarting(false);
    }
  };

  return (
    <Screen>
      <Text style={t.h1}>Тренировки</Text>
      <ActiveWorkoutBanner />
      <ErrorText>{error}</ErrorText>

      {data && !data.catalogReady ? (
        <Card title="Каталог загружается">
          <Text style={t.bodySecondary}>
            Для первой загрузки каталога упражнений нужен интернет.
          </Text>
          <Button
            kind="secondary"
            label="Загрузить сейчас"
            loading={syncing}
            onPress={() => void syncNow()}
          />
        </Card>
      ) : null}

      {data?.activeProgram && data.nextDay ? (
        <Card
          title="Следующая тренировка"
          right={<Text style={t.caption}>{data.activeProgram.name}</Text>}
        >
          <Text style={t.h2}>{data.nextDay.name}</Text>
          <Text style={t.bodySecondary}>
            Упражнений: {data.nextDay.exercises.length} · подходов:{' '}
            {data.nextDay.exercises.reduce((s, e) => s + e.workingSets, 0)}
          </Text>
          {!data.activeWorkout ? (
            <Button label="Начать тренировку" loading={starting} onPress={() => void start()} />
          ) : null}
          <Button
            kind="ghost"
            label="Открыть программу"
            onPress={() => router.push(`/programs/${data.activeProgram!.id}`)}
          />
        </Card>
      ) : null}

      {data && !data.activeProgram && data.recommended.length ? (
        <Card title="Подходящие программы">
          <Text style={t.caption}>Подобраны по анкете: место, дни в неделю и опыт.</Text>
          {data.recommended.map((m) => (
            <View key={m.program.id} style={{ gap: 4 }}>
              <Button
                kind="secondary"
                label={m.program.name}
                onPress={() => router.push(`/programs/${m.program.id}`)}
              />
              <Text style={t.caption}>
                {m.program.daysPerWeek} дн./нед. ·{' '}
                {m.reasons.map((r) => MATCH_REASON_TEXT[r]).join(', ')}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}

      <Row>
        <View style={{ flex: 1 }}>
          <Button kind="secondary" label="Все программы" onPress={() => router.push('/programs')} />
        </View>
        <View style={{ flex: 1 }}>
          <Button kind="secondary" label="Упражнения" onPress={() => router.push('/exercises')} />
        </View>
      </Row>

      <Card title="История">
        {data?.history.length ? (
          data.history.map((h) => (
            <Row key={h.id} style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <Text style={t.body} onPress={() => router.push(`/workout/${h.id}`)}>
                  {h.name}
                </Text>
                <Text style={t.caption}>
                  {dateFmt.format(new Date(h.startedAt))}
                  {h.finishedAt
                    ? ` · ${formatDuration(Date.parse(h.finishedAt) - Date.parse(h.startedAt))}`
                    : ''}
                  {h.status === 'abandoned' ? ' · прервана' : ''}
                </Text>
              </View>
              <Text style={t.caption}>
                {h.completedSets} подх.{h.tonnageKg ? ` · ${Math.round(h.tonnageKg)} кг` : ''}
              </Text>
            </Row>
          ))
        ) : (
          <Text style={t.bodySecondary}>Тренировок пока нет</Text>
        )}
      </Card>
    </Screen>
  );
}
