import {
  formatDuration,
  restTimerRemainingMs,
  type ProgressionRecommendation,
} from '@volt/calculations';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  hideWorkoutLive,
  nativeScheduler,
  notificationPermission,
  showWorkoutLive,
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
import { Button, Chips, ErrorText, ProgressBar, Row, Screen } from '../../src/ui/components';
import { formatSetTarget, PROGRESSION_TEXT } from '../../src/ui/labels';
import { useKeyboardOffset } from '../../src/ui/keyboard';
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
  const [focus, setFocus] = useState<string | null>(null);
  const kbOffset = useKeyboardOffset();

  const { data } = useLiveQuery(
    async (db) => {
      const w = await getWorkout(db, id);
      if (!w) return null;
      const exercises = await getExercisesByIds(
        db,
        w.exercises.map((e) => e.exerciseId),
      );
      const extra = new Map<string, ExerciseExtra>();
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
  // Текущее упражнение — первое, где остались невыполненные подходы.
  const current = data?.w.exercises.find((e) => e.sets.some((s) => !s.completed))?.id ?? null;
  useEffect(() => setFocus(null), [current]);
  // Уведомление об окончании отдыха — на случай, если приложение свёрнуто.
  const restEndsAt = active && data?.w.rest ? data.w.rest.endsAtMs : null;
  useEffect(() => {
    void (async () => {
      if ((await notificationPermission()) !== 'granted') return;
      await scheduleRestEnd(account.db, nativeScheduler, restEndsAt);
    })().catch(() => undefined);
  }, [restEndsAt, account.db]);
  // Постоянное уведомление: что делать дальше и когда закончится отдых — видно без открытия приложения.
  const live = (() => {
    if (!data || !active) return null;
    const ws = data.w;
    const se = ws.exercises.find((e) => e.id === current);
    const done = ws.exercises.reduce((n, e) => n + e.sets.filter((s) => s.completed).length, 0);
    const total = ws.exercises.reduce((n, e) => n + e.sets.length, 0);
    const title = `${ws.name} · ${done}/${total} подходов`;
    if (!se) return { title, body: 'Все подходы выполнены — можно завершать' };
    const ex = data.exercises.get(se.exerciseId);
    const i = se.sets.findIndex((s) => !s.completed);
    const set = se.sets[i];
    const target =
      set && set.weightKg != null && set.reps != null
        ? ` · ${set.weightKg} кг × ${set.reps}`
        : set?.reps != null
          ? ` · ${set.reps} повт.`
          : '';
    const next = `${ex?.nameRu ?? 'упражнение'}, подход ${i + 1}${target}`;
    const endsAt = ws.rest?.endsAtMs ?? null;
    return endsAt && endsAt > Date.now()
      ? {
          title,
          body: `Отдых до ${new Date(endsAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}. Дальше: ${next}`,
        }
      : { title, body: `Сейчас: ${next}` };
  })();
  const liveKey = live ? `${live.title}|${live.body}` : null;
  useEffect(() => {
    if (!live) {
      if (data && !active) void hideWorkoutLive();
      return;
    }
    void showWorkoutLive(live.title, live.body, id).catch(() => undefined);
    // Обновляем только при смене текста.
  }, [liveKey]);
  if (!data)
    return (
      <Screen edges={['bottom']}>
        <Text style={t.bodySecondary}>Тренировка не найдена</Text>
      </Screen>
    );
  const { w } = data;
  const restLeft = w.rest ? restTimerRemainingMs(w.rest, now) : 0;
  const resting = active && w.rest !== null && (restLeft > 0 || w.rest.pausedRemainingMs != null);
  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    fn().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Ошибка'));
  };

  const finish = async () => {
    await finishWorkout(account.actions, w.id, {
      perceivedDifficulty: difficulty ? Number(difficulty) : null,
      notes: null,
    });
    await hideWorkoutLive();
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
            await hideWorkoutLive();
            router.back();
          }),
      },
    ]);

  const summary = summarize(w);
  const elapsed = active
    ? formatDuration(now - Date.parse(w.startedAt) - w.pausedTotalMs)
    : w.finishedAt
      ? formatDuration(Date.parse(w.finishedAt) - Date.parse(w.startedAt))
      : '—';
  const totalSets = w.exercises.reduce((n, e) => n + e.sets.length, 0);
  const currentSe = w.exercises.find((e) => e.id === current);
  const currentName = currentSe
    ? (data.exercises.get(currentSe.exerciseId)?.nameRu ?? currentSe.exerciseId)
    : null;
  const nextSetNo = currentSe ? currentSe.sets.findIndex((s) => !s.completed) + 1 : 0;
  const expanded = focus ?? current;

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <Stack.Screen
        options={{
          title: active ? w.name : 'Итоги тренировки',
          headerRight: active
            ? () => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Прервать тренировку"
                  onPress={confirmAbandon}
                  hitSlop={8}
                  style={styles.headerAction}
                >
                  <Text style={[t.caption, { color: colors.error }]}>Прервать</Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="padding"
        keyboardVerticalOffset={kbOffset}
      >
        {/* Верхняя панель не прокручивается: время, отдых и следующий подход всегда на виду. */}
        <View style={styles.topBar} accessibilityLiveRegion="polite">
          {resting && w.rest ? (
            <>
              <View style={styles.topRow}>
                <View>
                  <Text style={t.label}>ОТДЫХ</Text>
                  <Text
                    style={[t.metricL, { color: colors.primary }]}
                    accessibilityLabel={`Отдых, осталось ${Math.ceil(restLeft / 1000)} секунд`}
                  >
                    {formatDuration(restLeft)}
                  </Text>
                </View>
                <View style={styles.restButtons}>
                  <Pill
                    label="−15"
                    onPress={() => run(() => adjustRest(account.actions, w.id, -15))}
                  />
                  <Pill
                    label="+15"
                    onPress={() => run(() => adjustRest(account.actions, w.id, 15))}
                  />
                  <Pill
                    label="Дальше"
                    strong
                    onPress={() => run(() => skipRest(account.actions, w.id))}
                  />
                </View>
              </View>
              <ProgressBar
                value={w.rest.durationMs - restLeft}
                max={w.rest.durationMs}
                label="Прогресс отдыха"
              />
            </>
          ) : (
            <View style={styles.topRow}>
              <View>
                <Text style={t.label}>
                  {active ? 'ИДЁТ' : w.status === 'abandoned' ? 'ПРЕРВАНА' : 'ЗАВЕРШЕНА'}
                </Text>
                <Text style={t.metricL}>{elapsed}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', flexShrink: 1 }}>
                <Text style={t.bodyStrong}>
                  {summary.completedSets}/{totalSets} подходов
                </Text>
                <Text style={t.caption} numberOfLines={1}>
                  {active && w.rest
                    ? 'Отдых окончен'
                    : summary.tonnageKg
                      ? `Тоннаж ${Math.round(summary.tonnageKg)} кг`
                      : ''}
                </Text>
              </View>
            </View>
          )}
          {active && currentName ? (
            <Text style={t.caption} numberOfLines={1}>
              Дальше: <Text style={{ color: colors.textPrimary }}>{currentName}</Text>, подход{' '}
              {nextSetNo}
            </Text>
          ) : null}
        </View>

        <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
          <ErrorText>{error}</ErrorText>
          {w.exercises.map((se, i) => (
            <ExerciseCard
              key={se.id}
              index={i}
              se={se}
              ex={data.exercises.get(se.exerciseId)}
              extra={data.extra.get(se.id)}
              active={active}
              open={!active || se.id === expanded}
              onToggle={() => setFocus(se.id === expanded ? '' : se.id)}
              onError={setError}
              sessionId={w.id}
            />
          ))}
          {!active && w.exercises.length === 0 ? (
            <Text style={t.bodySecondary}>В тренировке нет упражнений</Text>
          ) : null}
        </ScrollView>

        {active ? (
          <View style={styles.bottomBar}>
            {finishing ? (
              <>
                <Text style={t.bodyStrong}>Насколько тяжело было? 1–10, можно пропустить</Text>
                <Chips
                  options={['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].map((v) => ({
                    value: v,
                    label: v,
                  }))}
                  value={difficulty}
                  onChange={setDifficulty}
                />
                <Row>
                  <Button compact kind="ghost" label="Отмена" onPress={() => setFinishing(false)} />
                  <Button compact label="Завершить" onPress={() => run(finish)} />
                </Row>
              </>
            ) : (
              <>
                {!account.user.isGuest ? (
                  <VoicePanel
                    workout={w}
                    names={
                      new Map(
                        [...data.exercises].map(
                          ([exId, ex]) => [exId, ex.nameRu] as [string, string],
                        ),
                      )
                    }
                    onFinishRequested={() => setFinishing(true)}
                  />
                ) : null}
                <Row>
                  <Button
                    compact
                    kind="secondary"
                    label="+ Упражнение"
                    onPress={() =>
                      router.push({ pathname: '/exercises', params: { sessionId: w.id } })
                    }
                  />
                  <Button compact label="Завершить" onPress={() => setFinishing(true)} />
                </Row>
              </>
            )}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

interface ExerciseExtra {
  last: Awaited<ReturnType<typeof lastPerformance>>;
  rec: ProgressionRecommendation | null;
}

function Pill({
  label,
  onPress,
  strong,
}: {
  label: string;
  onPress: () => void;
  strong?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        strong && { backgroundColor: colors.primary, borderColor: colors.primary },
        pressed && { opacity: 0.7 },
      ]}
    >
      <Text style={[t.bodyStrong, { color: strong ? colors.onPrimary : colors.textPrimary }]}>
        {label}
      </Text>
    </Pressable>
  );
}

function LinkAction({
  label,
  onPress,
  danger,
}: {
  label: string;
  onPress: () => void;
  danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={styles.linkAction}
    >
      <Text style={[t.caption, { color: danger ? colors.error : colors.primary }]}>{label}</Text>
    </Pressable>
  );
}

function ExerciseCard({
  index,
  se,
  ex,
  extra,
  active,
  open,
  onToggle,
  sessionId,
  onError,
}: {
  index: number;
  se: SessionExerciseRecord;
  ex: CachedExercise | undefined;
  extra: ExerciseExtra | undefined;
  active: boolean;
  open: boolean;
  onToggle: () => void;
  sessionId: string;
  onError: (m: string | null) => void;
}) {
  const account = useAccount();
  const tracking = ex?.tracking ?? 'reps';
  const done = se.sets.filter((s) => s.completed).length;
  const anyDone = done > 0;
  const allDone = se.sets.length > 0 && done === se.sets.length;
  const rec = extra?.rec;
  const name = ex?.nameRu ?? se.exerciseId;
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
  const showWeight = tracking === 'reps' && se.sets.some((s) => s.loadType !== 'bodyweight');
  const unit = tracking === 'reps' ? 'повт.' : tracking === 'time' ? 'сек' : 'мин';

  return (
    <View style={[styles.card, open && active && styles.cardOpen]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}, выполнено ${done} из ${se.sets.length}`}
        accessibilityState={{ expanded: open }}
        onPress={active ? onToggle : () => router.push(`/exercises/${se.exerciseId}`)}
        style={styles.cardHeader}
      >
        <View style={[styles.badge, allDone && { backgroundColor: colors.success }]}>
          <Text style={[t.caption, { color: allDone ? colors.onPrimary : colors.textPrimary }]}>
            {allDone ? '✓' : index + 1}
          </Text>
        </View>
        <Text style={[t.bodyStrong, { flex: 1 }]} numberOfLines={open ? 2 : 1}>
          {name}
        </Text>
        <Text style={t.caption}>
          {done}/{se.sets.length}
        </Text>
        {active ? <Text style={t.caption}>{open ? '▴' : '▾'}</Text> : null}
      </Pressable>
      {open ? (
        <>
          <Text style={t.caption}>
            {formatSetTarget(tracking, se.repMin ?? se.sets[0]?.durationSec ?? null, se.repMax)}
            {se.restSec ? ` · отдых ${se.restSec} с` : ''}
            {extra?.last
              ? ` · прошлый раз: ${extra.last.sets.map((s) => (s.weightKg != null ? `${s.weightKg}×${s.reps ?? '—'}` : (s.reps ?? (s.durationSec ? `${s.durationSec}с` : '—')))).join(', ')}`
              : ''}
          </Text>
          {active && rec && rec.reason !== 'no_data' && !anyDone ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Применить рекомендацию"
              onPress={() => run(applyRec)}
              style={styles.rec}
            >
              <Text style={[t.caption, { color: colors.info, flex: 1 }]}>
                {rec.suggestedWeightKg} кг × {rec.suggestedRepsTarget}:{' '}
                {PROGRESSION_TEXT[rec.reason]}
              </Text>
              <Text style={[t.caption, { color: colors.primary }]}>Применить</Text>
            </Pressable>
          ) : null}
          <View style={styles.setsHeader}>
            <Text style={[t.label, { width: 24 }]}>#</Text>
            {showWeight ? <Text style={[t.label, styles.colHead]}>КГ</Text> : null}
            <Text style={[t.label, styles.colHead]}>{unit.toUpperCase()}</Text>
            <View style={{ width: active ? 88 : 24 }} />
          </View>
          {se.sets.map((s, i) => (
            <SetRow
              key={s.id}
              index={i}
              set={s}
              prev={extra?.last?.sets[i] ?? null}
              tracking={tracking}
              active={active}
              sessionId={sessionId}
              restSec={se.restSec}
              onError={onError}
            />
          ))}
          {active ? (
            <View style={styles.actionsRow}>
              <LinkAction
                label="+ подход"
                onPress={() => run(() => addSet(account.actions, se.id))}
              />
              {!anyDone ? (
                <LinkAction
                  label="Заменить"
                  onPress={() =>
                    router.push({
                      pathname: '/exercises',
                      params: {
                        sessionId,
                        replace: se.id,
                        current: se.exerciseId,
                        similar: ex?.alternativeIds.join(',') ?? '',
                        muscle: ex?.primaryMuscleId ?? '',
                      },
                    })
                  }
                />
              ) : null}
              {!account.user.isGuest ? (
                <LinkAction
                  label="Техника"
                  onPress={() =>
                    router.push({
                      pathname: '/coach/technique',
                      params: { exerciseId: se.exerciseId },
                    })
                  }
                />
              ) : null}
              <LinkAction
                label="Описание"
                onPress={() => router.push(`/exercises/${se.exerciseId}`)}
              />
              <LinkAction
                label="Убрать"
                danger
                onPress={() => run(() => removeExercise(account.actions, se.id))}
              />
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function SetRow({
  index,
  set,
  prev,
  tracking,
  active,
  sessionId,
  restSec,
  onError,
}: {
  index: number;
  set: SetRecord;
  prev: { weightKg: number | null; reps: number | null; durationSec: number | null } | null;
  tracking: 'reps' | 'time' | 'cardio';
  active: boolean;
  sessionId: string;
  restSec: number | null;
  onError: (m: string | null) => void;
}) {
  const account = useAccount();
  const showWeight = tracking === 'reps' && set.loadType !== 'bodyweight';
  const amountOf = (s: { reps: number | null; durationSec: number | null }): number | null =>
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
  const prevAmount = prev ? amountOf(prev) : null;
  const editable = active && !set.completed;

  return (
    <View style={[styles.setRow, set.completed && styles.setDone]}>
      <Text style={[t.caption, { width: 24 }]}>{index + 1}</Text>
      {showWeight ? (
        <TextInput
          accessibilityLabel={`Подход ${index + 1}, вес в килограммах`}
          editable={editable}
          value={weight}
          onChangeText={setWeight}
          onEndEditing={() =>
            void updateSet(account.actions, set.id, { weightKg: num(weight) }).catch(
              () => undefined,
            )
          }
          keyboardType="decimal-pad"
          placeholder={prev?.weightKg != null ? String(prev.weightKg) : 'кг'}
          placeholderTextColor={colors.disabled}
          selectTextOnFocus
          style={[styles.setInput, !editable && styles.setInputLocked]}
        />
      ) : null}
      <TextInput
        accessibilityLabel={`Подход ${index + 1}, ${unit}`}
        editable={editable}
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
        placeholder={prevAmount != null ? String(prevAmount) : unit}
        placeholderTextColor={colors.disabled}
        selectTextOnFocus
        style={[styles.setInput, !editable && styles.setInputLocked]}
      />
      {active ? (
        <View style={{ flexDirection: 'row', gap: 4, width: 88, justifyContent: 'flex-end' }}>
          {!set.completed ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Удалить подход ${index + 1}`}
              onPress={() => void removeSet(account.actions, set.id)}
              hitSlop={4}
              style={styles.removeSet}
            >
              <Text style={t.caption}>✕</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: set.completed }}
            accessibilityLabel={`Подход ${index + 1} выполнен`}
            onPress={toggle}
            style={[styles.check, set.completed && { backgroundColor: colors.primary }]}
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
      ) : (
        <Text
          style={[
            t.caption,
            { width: 24, color: set.completed ? colors.success : colors.disabled },
          ]}
        >
          {set.completed ? '✓' : '—'}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  headerAction: { minHeight: 40, justifyContent: 'center', paddingHorizontal: spacing.xs },
  topBar: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    gap: spacing.xxs,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  restButtons: { flexDirection: 'row', gap: spacing.xxs },
  pill: {
    minHeight: 40,
    minWidth: 52,
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.surfaceSecondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: { padding: spacing.sm, gap: spacing.xs, paddingBottom: spacing.lg },
  card: {
    backgroundColor: colors.card,
    borderColor: colors.cardBorder,
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
    gap: spacing.xxs,
  },
  cardOpen: { borderColor: colors.primary, paddingBottom: spacing.xs },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44 },
  badge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.surfaceSecondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rec: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    padding: spacing.xs,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceSecondary,
  },
  setsHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: 2 },
  colHead: { flex: 1, textAlign: 'center' },
  setRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  setDone: { opacity: 0.75 },
  setInput: {
    flex: 1,
    height: 40,
    paddingHorizontal: spacing.xs,
    paddingVertical: 0,
    borderRadius: radii.sm,
    backgroundColor: colors.surfaceSecondary,
    color: colors.textPrimary,
    fontSize: 17,
    textAlign: 'center',
  },
  setInputLocked: { backgroundColor: 'transparent' },
  removeSet: { width: 32, height: 40, alignItems: 'center', justifyContent: 'center' },
  check: {
    width: 48,
    height: 40,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceSecondary,
  },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: 0 },
  linkAction: { minHeight: 36, justifyContent: 'center' },
  bottomBar: {
    padding: spacing.sm,
    gap: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
    backgroundColor: colors.card,
  },
});
