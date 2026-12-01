import {
  formatDuration,
  restTimerRemainingMs,
  type ProgressionRecommendation,
} from '@volt/calculations';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, TextInput, View } from 'react-native';
import {
  nativeScheduler,
  notificationPermission,
} from '../../src/core/engagement/notifications-native';
import { scheduleRestEnd } from '../../src/core/engagement/reminders';
import { getExercisesByIds, type CachedExercise } from '../../src/core/training/catalog';
import {
  abandonWorkout,
  addSet,
  adjustRest,
  completeSet,
  finishWorkout,
  getWorkout,
  lastPerformance,
  progressionFor,
  removeExercise,
  removeSet,
  skipRest,
  summarize,
  uncompleteSet,
  updateSet,
  type SessionExerciseRecord,
  type SetRecord,
} from '../../src/core/training/workout';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, Chips, ErrorText, Row, Screen } from '../../src/ui/components';
import { formatSetTarget, PROGRESSION_TEXT } from '../../src/ui/labels';
import { VoicePanel } from '../../src/ui/VoicePanel';
import { colors, radii, spacing, t } from '../../src/ui/theme';

function useNow(intervalMs: number, active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, active]);
  return now;
}

const num = (s: string): number | null => {
  const v = Number(s.replace(',', '.'));
  return s.trim() === '' || !Number.isFinite(v) || v < 0 ? null : v;
};

export default function WorkoutScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const account = useAccount();
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [difficulty, setDifficulty] = useState<string | null>(null);

  const { data } = useLiveQuery(
    async (db) => {
      const w = await getWorkout(db, id);
      if (!w) return null;
      const exercises = await getExercisesByIds(
        db,
        w.exercises.map((e) => e.exerciseId),
      );
      const extra = new Map<
        string,
        { last: Awaited<ReturnType<typeof lastPerformance>>; rec: ProgressionRecommendation | null }
      >();
      for (const se of w.exercises) {
        const ex = exercises.get(se.exerciseId);
        extra.set(se.id, {
          last: await lastPerformance(db, se.exerciseId, w.id),
          rec:
            ex && se.repMin && se.repMax
              ? await progressionFor(db, ex, se.repMin, se.repMax, w.id)
              : null,
        });
      }
      return { w, exercises, extra };
    },
    [id],
  );

  const active = data?.w.status === 'active';
  const now = useNow(1000, active);
  // Уведомление об окончании отдыха — на случай, если приложение свёрнуто.
  const restEndsAt = active && data?.w.rest ? data.w.rest.endsAtMs : null;
  useEffect(() => {
    void (async () => {
      if ((await notificationPermission()) !== 'granted') return;
      await scheduleRestEnd(account.db, nativeScheduler, restEndsAt);
    })().catch(() => undefined);
  }, [restEndsAt, account.db]);
  if (!data)
    return (
      <Screen edges={['bottom']}>
        <Text style={t.bodySecondary}>Тренировка не найдена</Text>
      </Screen>
    );
  const { w } = data;
  const restLeft = w.rest ? restTimerRemainingMs(w.rest, now) : 0;
  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    fn().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Ошибка'));
  };

  const finish = async () => {
    await finishWorkout(account.actions, w.id, {
      perceivedDifficulty: difficulty ? Number(difficulty) : null,
      notes: null,
    });
    setFinishing(false);
  };

  const confirmAbandon = () =>
    Alert.alert('Прервать тренировку?', 'Выполненные подходы сохранятся в истории.', [
      { text: 'Продолжить', style: 'cancel' },
      {
        text: 'Прервать',
        style: 'destructive',
        onPress: () =>
          run(async () => {
            await abandonWorkout(account.actions, w.id);
            router.back();
          }),
      },
    ]);

  const summary = summarize(w);

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: active ? 'Тренировка' : 'Итоги тренировки' }} />
      <Text style={t.h2}>{w.name}</Text>
      <Text style={t.caption}>
        {active
          ? `Идёт ${formatDuration(now - Date.parse(w.startedAt) - w.pausedTotalMs)}`
          : `${w.status === 'abandoned' ? 'Прервана' : 'Завершена'} · ${w.finishedAt ? formatDuration(Date.parse(w.finishedAt) - Date.parse(w.startedAt)) : ''}`}
        {` · подходов ${summary.completedSets}`}
        {summary.tonnageKg ? ` · тоннаж ${Math.round(summary.tonnageKg)} кг` : ''}
      </Text>
      <ErrorText>{error}</ErrorText>
      {active && !account.user.isGuest ? (
        <VoicePanel
          workout={w}
          names={
            new Map([...data.exercises].map(([exId, ex]) => [exId, ex.nameRu] as [string, string]))
          }
          onFinishRequested={() => setFinishing(true)}
        />
      ) : null}

      {active && w.rest && (restLeft > 0 || w.rest.pausedRemainingMs) ? (
        <View
          style={{
            backgroundColor: colors.surfaceSecondary,
            borderRadius: radii.card,
            padding: spacing.md,
            gap: spacing.xs,
          }}
          accessibilityLiveRegion="polite"
        >
          <Text style={t.label}>ОТДЫХ</Text>
          <Text
            style={t.metricXL}
            accessibilityLabel={`Отдых, осталось ${Math.ceil(restLeft / 1000)} секунд`}
          >
            {formatDuration(restLeft)}
          </Text>
          <Row>
            <Button
              compact
              kind="secondary"
              label="−15 с"
              onPress={() => run(() => adjustRest(account.actions, w.id, -15))}
            />
            <Button
              compact
              kind="secondary"
              label="+15 с"
              onPress={() => run(() => adjustRest(account.actions, w.id, 15))}
            />
            <Button
              compact
              kind="secondary"
              label="Пропустить"
              onPress={() => run(() => skipRest(account.actions, w.id))}
            />
          </Row>
        </View>
      ) : active && w.rest ? (
        <Text style={[t.bodyStrong, { color: colors.primary }]} accessibilityLiveRegion="assertive">
          Отдых окончен — следующий подход
        </Text>
      ) : null}

      {w.exercises.map((se) => (
        <ExerciseCard
          key={se.id}
          se={se}
          ex={data.exercises.get(se.exerciseId)}
          extra={data.extra.get(se.id)}
          active={active}
          onError={setError}
          sessionId={w.id}
        />
      ))}

      {active ? (
        <>
          <Button
            kind="secondary"
            label="Добавить упражнение"
            onPress={() => router.push({ pathname: '/exercises', params: { sessionId: w.id } })}
          />
          {finishing ? (
            <Card title="Насколько тяжело было?">
              <Text style={t.caption}>
                1 — очень легко, 10 — предельно тяжело. Можно пропустить.
              </Text>
              <Chips
                options={['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].map((v) => ({
                  value: v,
                  label: v,
                }))}
                value={difficulty}
                onChange={setDifficulty}
              />
              <Button label="Завершить тренировку" onPress={() => run(finish)} />
              <Button kind="ghost" label="Отмена" onPress={() => setFinishing(false)} />
            </Card>
          ) : (
            <Button label="Завершить" onPress={() => setFinishing(true)} />
          )}
          <Button kind="danger" label="Прервать" onPress={confirmAbandon} />
        </>
      ) : null}
    </Screen>
  );
}

function ExerciseCard({
  se,
  ex,
  extra,
  active,
  sessionId,
  onError,
}: {
  se: SessionExerciseRecord;
  ex: CachedExercise | undefined;
  extra:
    | { last: Awaited<ReturnType<typeof lastPerformance>>; rec: ProgressionRecommendation | null }
    | undefined;
  active: boolean;
  sessionId: string;
  onError: (m: string | null) => void;
}) {
  const account = useAccount();
  const tracking = ex?.tracking ?? 'reps';
  const anyDone = se.sets.some((s) => s.completed);
  const rec = extra?.rec;
  const applyRec = async () => {
    if (!rec) return;
    for (const s of se.sets.filter((x) => !x.completed))
      await updateSet(account.actions, s.id, {
        weightKg: rec.suggestedWeightKg,
        reps: rec.suggestedRepsTarget,
      });
  };
  const run = (fn: () => Promise<unknown>) => {
    onError(null);
    fn().catch((e: unknown) => onError(e instanceof Error ? e.message : 'Ошибка'));
  };

  return (
    <Card>
      <Pressable
        accessibilityRole="link"
        onPress={() => router.push(`/exercises/${se.exerciseId}`)}
      >
        <Text style={t.h3}>{ex?.nameRu ?? se.exerciseId}</Text>
      </Pressable>
      <Text style={t.caption}>
        Цель: {formatSetTarget(tracking, se.repMin ?? se.sets[0]?.durationSec ?? null, se.repMax)}
        {se.restSec ? ` · отдых ${se.restSec} с` : ''}
        {extra?.last
          ? ` · прошлый раз: ${extra.last.sets.map((s) => (s.weightKg != null ? `${s.weightKg}×${s.reps ?? '—'}` : (s.reps ?? (s.durationSec ? `${s.durationSec}с` : '—')))).join(', ')}`
          : ''}
      </Text>
      {active && rec && rec.reason !== 'no_data' && !anyDone ? (
        <View style={{ gap: 4 }}>
          <Text style={[t.caption, { color: colors.info }]}>
            Рекомендация: {rec.suggestedWeightKg} кг × {rec.suggestedRepsTarget}.{' '}
            {PROGRESSION_TEXT[rec.reason]}
          </Text>
          <Button
            compact
            kind="ghost"
            label="Применить рекомендацию"
            onPress={() => run(applyRec)}
          />
        </View>
      ) : null}
      {se.sets.map((s, i) => (
        <SetRow
          key={s.id}
          index={i}
          set={s}
          tracking={tracking}
          active={active}
          sessionId={sessionId}
          restSec={se.restSec}
          onError={onError}
        />
      ))}
      {active ? (
        <Row style={{ flexWrap: 'wrap' }}>
          <Button
            compact
            kind="ghost"
            label="+ подход"
            onPress={() => run(() => addSet(account.actions, se.id))}
          />
          {!account.user.isGuest ? (
            <Button
              compact
              kind="ghost"
              label="Техника"
              onPress={() =>
                router.push({ pathname: '/coach/technique', params: { exerciseId: se.exerciseId } })
              }
            />
          ) : null}
          {!anyDone && ex?.alternativeIds.length ? (
            <Button
              compact
              kind="ghost"
              label="Заменить"
              onPress={() =>
                router.push({
                  pathname: '/exercises',
                  params: { sessionId, replace: se.id, only: ex.alternativeIds.join(',') },
                })
              }
            />
          ) : null}
          <Button
            compact
            kind="ghost"
            label="Убрать"
            onPress={() => run(() => removeExercise(account.actions, se.id))}
          />
        </Row>
      ) : null}
    </Card>
  );
}

function SetRow({
  index,
  set,
  tracking,
  active,
  sessionId,
  restSec,
  onError,
}: {
  index: number;
  set: SetRecord;
  tracking: 'reps' | 'time' | 'cardio';
  active: boolean;
  sessionId: string;
  restSec: number | null;
  onError: (m: string | null) => void;
}) {
  const account = useAccount();
  const showWeight = tracking === 'reps' && set.loadType !== 'bodyweight';
  const amountOf = (s: SetRecord) =>
    tracking === 'reps'
      ? s.reps
      : tracking === 'cardio'
        ? s.durationSec != null
          ? Math.round(s.durationSec / 60)
          : null
        : s.durationSec;
  const [weight, setWeight] = useState(set.weightKg != null ? String(set.weightKg) : '');
  const [amount, setAmount] = useState(amountOf(set) != null ? String(amountOf(set)) : '');
  useEffect(() => {
    setWeight(set.weightKg != null ? String(set.weightKg) : '');
    const a =
      tracking === 'reps'
        ? set.reps
        : tracking === 'cardio'
          ? set.durationSec != null
            ? Math.round(set.durationSec / 60)
            : null
          : set.durationSec;
    setAmount(a != null ? String(a) : '');
  }, [set.weightKg, set.reps, set.durationSec, tracking]);

  const values = () => {
    const a = num(amount);
    return {
      weightKg: showWeight ? num(weight) : set.loadType === 'bodyweight' ? null : set.weightKg,
      reps: tracking === 'reps' && a !== null ? Math.round(a) : null,
      durationSec:
        tracking === 'time' && a !== null
          ? Math.round(a)
          : tracking === 'cardio' && a !== null
            ? Math.round(a * 60)
            : null,
    };
  };

  const toggle = () => {
    onError(null);
    const v = values();
    if (!set.completed && v.reps === null && v.durationSec === null)
      return onError('Укажи повторы или время');
    const p = set.completed
      ? uncompleteSet(account.actions, set.id)
      : completeSet(account.actions, sessionId, set.id, v, restSec);
    p.catch((e: unknown) => onError(e instanceof Error ? e.message : 'Ошибка'));
  };

  const unit = tracking === 'reps' ? 'повт.' : tracking === 'time' ? 'сек' : 'мин';
  const inputStyle = {
    minWidth: 64,
    minHeight: 44,
    paddingHorizontal: spacing.xs,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceSecondary,
    color: colors.textPrimary,
    fontSize: 16,
    textAlign: 'center' as const,
  };

  return (
    <Row style={{ opacity: set.completed ? 0.7 : 1 }}>
      <Text style={[t.caption, { width: 24 }]}>{index + 1}</Text>
      {showWeight ? (
        <>
          <TextInput
            accessibilityLabel={`Подход ${index + 1}, вес в килограммах`}
            editable={active && !set.completed}
            value={weight}
            onChangeText={setWeight}
            onEndEditing={() =>
              void updateSet(account.actions, set.id, { weightKg: num(weight) }).catch(
                () => undefined,
              )
            }
            keyboardType="decimal-pad"
            placeholder="кг"
            placeholderTextColor={colors.disabled}
            style={inputStyle}
          />
          <Text style={t.caption}>кг ×</Text>
        </>
      ) : null}
      <TextInput
        accessibilityLabel={`Подход ${index + 1}, ${unit}`}
        editable={active && !set.completed}
        value={amount}
        onChangeText={setAmount}
        onEndEditing={() => {
          const v = values();
          void updateSet(account.actions, set.id, {
            reps: v.reps,
            durationSec: v.durationSec,
          }).catch(() => undefined);
        }}
        keyboardType="number-pad"
        placeholder={unit}
        placeholderTextColor={colors.disabled}
        style={inputStyle}
      />
      <Text style={t.caption}>{unit}</Text>
      {active ? (
        <View style={{ marginLeft: 'auto', flexDirection: 'row', gap: 4 }}>
          {!set.completed ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Удалить подход ${index + 1}`}
              onPress={() => void removeSet(account.actions, set.id)}
              style={{
                minWidth: 36,
                minHeight: 44,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={t.caption}>✕</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: set.completed }}
            accessibilityLabel={`Подход ${index + 1} выполнен`}
            onPress={toggle}
            style={{
              minWidth: 48,
              minHeight: 44,
              borderRadius: radii.sm,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: set.completed ? colors.primary : colors.surfaceSecondary,
            }}
          >
            <Text
              style={[
                t.bodyStrong,
                { color: set.completed ? colors.onPrimary : colors.textPrimary },
              ]}
            >
              ✓
            </Text>
          </Pressable>
        </View>
      ) : set.completed ? (
        <Text style={[t.caption, { marginLeft: 'auto', color: colors.success }]}>✓</Text>
      ) : null}
    </Row>
  );
}
