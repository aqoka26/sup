import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, Text, TextInput, Vibration, View } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { Button, Card, Screen } from '@/components/ui';
import { exerciseById, programById, type ProgramExercise } from '@/data/exercises';
import { estimateOneRm, tonnage } from '@/lib/nutrition';
import { useApp, type Lift, type WorkoutSet } from '@/store/AppStore';
import { colors, font, radius, spacing } from '@/theme';

const LIFT_BY_EXERCISE: Record<string, Lift> = { 'bench-press': 'bench', squat: 'squat', deadlift: 'deadlift' };

interface Row extends WorkoutSet {
  key: string;
  restSec: number;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function RestTimer({ seconds, onDone, onCancel }: { seconds: number; onDone: () => void; onCancel: () => void }) {
  const [left, setLeft] = useState(seconds);
  const endAt = useRef(Date.now() + seconds * 1000);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const t = setInterval(() => {
      const l = Math.max(0, Math.round((endAt.current - Date.now()) / 1000));
      setLeft(l);
      if (l === 0) {
        clearInterval(t);
        Vibration.vibrate([0, 400, 200, 400]);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        doneRef.current();
      }
    }, 250);
    return () => clearInterval(t);
  }, []);

  return (
    <View
      style={{
        position: 'absolute',
        left: spacing.lg,
        right: spacing.lg,
        bottom: spacing.xl,
        backgroundColor: colors.accent,
        borderRadius: radius.card,
        padding: spacing.lg,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <View>
        <Text style={{ color: colors.accentText, fontWeight: '800', fontSize: 12, letterSpacing: 1 }}>ОТДЫХ</Text>
        <Text style={{ color: colors.accentText, fontWeight: '900', fontSize: 40, letterSpacing: -1 }}>{fmt(left)}</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Pressable
          onPress={() => {
            endAt.current += 30_000;
            setLeft((l) => l + 30);
          }}
          style={{ backgroundColor: colors.accentText, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 }}
        >
          <Text style={{ color: colors.accent, fontWeight: '800' }}>+30с</Text>
        </Pressable>
        <Pressable onPress={onCancel} style={{ backgroundColor: colors.accentText, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 }}>
          <Text style={{ color: colors.accent, fontWeight: '800' }}>Пропустить</Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function ActiveWorkoutScreen() {
  const { programId, exerciseId } = useLocalSearchParams<{ programId?: string; exerciseId?: string }>();
  const { workouts, saveWorkout, addStrength, latestLift } = useApp();
  const startedAt = useRef(new Date().toISOString());
  const [elapsed, setElapsed] = useState(0);
  const [rest, setRest] = useState<{ seconds: number; id: number } | null>(null);

  const program = programId ? programById(programId) : undefined;
  const title = program?.title ?? exerciseById(String(exerciseId))?.name ?? 'Тренировка';
  const plan: ProgramExercise[] = useMemo(
    () => program?.exercises ?? (exerciseId ? [{ exerciseId: String(exerciseId), sets: 4, reps: '8–12', restSec: 90 }] : []),
    [program, exerciseId],
  );

  /** Last used weight per exercise → prefill. */
  const lastWeight = (exId: string) => {
    for (const w of workouts) {
      const s = [...w.sets].reverse().find((x) => x.exerciseId === exId && x.done);
      if (s) return s;
    }
    return null;
  };

  const [rows, setRows] = useState<Row[]>(() =>
    plan.flatMap((p) => {
      const ex = exerciseById(p.exerciseId);
      const prev = lastWeight(p.exerciseId);
      const reps = parseInt(p.reps, 10) || 10;
      return Array.from({ length: p.sets }, (_, i) => ({
        key: `${p.exerciseId}-${i}`,
        exerciseId: p.exerciseId,
        exerciseName: ex?.name ?? p.exerciseId,
        weight: prev?.weight ?? 0,
        reps: prev?.reps ?? reps,
        done: false,
        restSec: p.restSec,
      }));
    }),
  );

  useEffect(() => {
    const t = setInterval(() => setElapsed(Math.round((Date.now() - Date.parse(startedAt.current)) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  const total = tonnage(rows);
  const doneCount = rows.filter((r) => r.done).length;

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const toggle = (row: Row) => {
    const done = !row.done;
    update(row.key, { done });
    if (done) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (row.restSec > 0) setRest({ seconds: row.restSec, id: Date.now() });
    } else {
      void Haptics.selectionAsync();
    }
  };

  const finish = () => {
    if (doneCount === 0) {
      Alert.alert('Нет выполненных подходов', 'Отметь хотя бы один подход или выйди без сохранения.', [
        { text: 'Остаться' },
        { text: 'Выйти', style: 'destructive', onPress: () => router.back() },
      ]);
      return;
    }
    const sets = rows.map(({ key: _k, restSec: _r, ...s }) => s);
    saveWorkout({ title, started_at: startedAt.current, finished_at: new Date().toISOString(), tonnage_kg: total, sets });

    // New 1RM records from the big three.
    const records: string[] = [];
    for (const [exId, lift] of Object.entries(LIFT_BY_EXERCISE)) {
      const best = Math.max(0, ...rows.filter((r) => r.done && r.exerciseId === exId).map((r) => estimateOneRm(r.weight, r.reps)));
      if (best > 0 && best > (latestLift(lift) ?? 0)) {
        addStrength(lift, best);
        records.push(`${exerciseById(exId)?.name}: ${best} кг`);
      }
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Alert.alert(
      'Тренировка завершена 🔥',
      `Тоннаж: ${total.toLocaleString('ru-RU')} кг\nПодходов: ${doneCount}\nВремя: ${fmt(elapsed)}${
        records.length ? `\n\nНовые рекорды 1ПМ:\n${records.join('\n')}` : ''
      }`,
      [{ text: 'Готово', onPress: () => router.back() }],
    );
  };

  const groups = plan.map((p) => ({ plan: p, rows: rows.filter((r) => r.exerciseId === p.exerciseId) }));

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen
        options={{
          title,
          headerRight: () => (
            <Pressable onPress={finish} hitSlop={10}>
              <Text style={{ color: colors.accent, fontWeight: '800', fontSize: 16 }}>Финиш</Text>
            </Pressable>
          ),
        }}
      />
      <Screen edges={['bottom']}>
        <Card style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <View>
            <Text style={font.overline}>Время</Text>
            <Text style={font.number}>{fmt(elapsed)}</Text>
          </View>
          <View>
            <Text style={font.overline}>Подходы</Text>
            <Text style={font.number}>
              {doneCount}/{rows.length}
            </Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={font.overline}>Тоннаж</Text>
            <Text style={[font.number, { color: colors.accent }]}>{total.toLocaleString('ru-RU')}</Text>
          </View>
        </Card>

        {groups.map(({ plan: p, rows: rs }) => (
          <Card key={p.exerciseId}>
            <Pressable
              onPress={() => router.push({ pathname: '/exercise/[id]', params: { id: p.exerciseId } })}
              style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}
            >
              <View style={{ flex: 1 }}>
                <Text style={font.h3}>{exerciseById(p.exerciseId)?.name}</Text>
                <Text style={font.caption}>
                  {p.sets} × {p.reps} · отдых {fmt(p.restSec)}
                </Text>
              </View>
              <Ionicons name="information-circle-outline" size={22} color={colors.textSecondary} />
            </Pressable>
            <View style={{ flexDirection: 'row', paddingHorizontal: 4 }}>
              <Text style={[font.overline, { width: 36 }]}>#</Text>
              <Text style={[font.overline, { flex: 1 }]}>Вес, кг</Text>
              <Text style={[font.overline, { flex: 1 }]}>Повторы</Text>
              <View style={{ width: 44 }} />
            </View>
            {rs.map((r, i) => (
              <View
                key={r.key}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.sm,
                  padding: 4,
                  borderRadius: 10,
                  backgroundColor: r.done ? 'rgba(204,255,0,0.08)' : 'transparent',
                }}
              >
                <Text style={{ width: 28, color: colors.textSecondary, fontWeight: '800' }}>{i + 1}</Text>
                {(['weight', 'reps'] as const).map((field) => (
                  <TextInput
                    key={field}
                    value={r[field] ? String(r[field]) : ''}
                    placeholder="0"
                    placeholderTextColor={colors.textSecondary}
                    keyboardType="decimal-pad"
                    onChangeText={(t) => update(r.key, { [field]: parseFloat(t.replace(',', '.')) || 0 })}
                    style={{
                      flex: 1,
                      backgroundColor: colors.elevated,
                      borderRadius: 10,
                      color: colors.text,
                      fontSize: 18,
                      fontWeight: '800',
                      textAlign: 'center',
                      paddingVertical: 8,
                    }}
                  />
                ))}
                <Pressable
                  onPress={() => toggle(r)}
                  style={{
                    width: 44,
                    height: 40,
                    borderRadius: 10,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: r.done ? colors.accent : colors.elevated,
                  }}
                >
                  <Ionicons name="checkmark" size={22} color={r.done ? colors.accentText : colors.textSecondary} />
                </Pressable>
              </View>
            ))}
            <Pressable
              onPress={() => {
                const last = rs[rs.length - 1];
                setRows((all) => {
                  const idx = all.findIndex((x) => x.key === last.key);
                  const copy = [...all];
                  copy.splice(idx + 1, 0, { ...last, key: `${last.key}-${Date.now()}`, done: false });
                  return copy;
                });
              }}
            >
              <Text style={[font.caption, { color: colors.accent, textAlign: 'center' }]}>+ Добавить подход</Text>
            </Pressable>
          </Card>
        ))}

        <Button title="Завершить тренировку" icon="flag" onPress={finish} />
      </Screen>
      {rest ? <RestTimer key={rest.id} seconds={rest.seconds} onDone={() => setRest(null)} onCancel={() => setRest(null)} /> : null}
    </View>
  );
}
