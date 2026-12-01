import type { VoiceCommand } from '@volt/validation';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { planVoiceSet, type VoiceSetPlan } from '../core/ai/voice';
import { describeError } from '../core/api/client';
import { addWater } from '../core/data/actions';
import { completeSet, skipRest, startRest, type WorkoutRecord } from '../core/training/workout';
import { useAccount } from '../state/AppProvider';
import { Button, Card, ErrorText, Row } from './components';
import { t } from './theme';
import { VoiceButton } from './VoiceButton';

type Pending =
  | { kind: 'set'; plan: VoiceSetPlan; transcript: string }
  | { kind: 'water'; ml: number; transcript: string }
  | { kind: 'info'; text: string; transcript: string };

const DEFAULT_REST_SEC = 90;

/**
 * Голосовые команды экрана. Запись в дневник (подход, вода) — только после подтверждения;
 * таймер отдыха запускается сразу. Еду и вопросы разбирает тренер в чате.
 */
export function VoicePanel({
  workout,
  names,
  onFinishRequested,
}: {
  workout?: WorkoutRecord;
  names?: ReadonlyMap<string, string>;
  onFinishRequested?: () => void;
}) {
  const account = useAccount();
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const screen: Record<string, unknown> = workout
    ? {
        screen: 'workout',
        exercises: workout.exercises.map((e) => names?.get(e.exerciseId) ?? e.exerciseId),
      }
    : { screen: 'coach' };

  const openCoach = (prompt: string) =>
    router.push({ pathname: '/coach/[id]', params: { id: 'new', prompt } });

  const handle = (cmd: VoiceCommand) => {
    setError(null);
    setPending(null);
    const transcript = cmd.transcript;
    if (cmd.needsClarification)
      return setPending({
        kind: 'info',
        text: cmd.clarificationQuestion ?? 'Не понял команду, повтори иначе.',
        transcript,
      });
    switch (cmd.command) {
      case 'log_set': {
        if (!workout)
          return setPending({
            kind: 'info',
            text: 'Подходы записываются на экране тренировки.',
            transcript,
          });
        const plan = planVoiceSet(workout, names ?? new Map(), cmd);
        return setPending(
          'error' in plan
            ? { kind: 'info', text: plan.error, transcript }
            : { kind: 'set', plan, transcript },
        );
      }
      case 'log_water':
        return setPending(
          cmd.waterMl
            ? { kind: 'water', ml: cmd.waterMl, transcript }
            : { kind: 'info', text: 'Сколько воды записать?', transcript },
        );
      case 'start_rest': {
        if (!workout)
          return setPending({ kind: 'info', text: 'Таймер отдыха — в тренировке.', transcript });
        const current = workout.exercises.find((e) => e.sets.some((s) => !s.completed));
        const sec = cmd.restSec ?? current?.restSec ?? DEFAULT_REST_SEC;
        void startRest(account.actions, workout.id, sec).catch((e: unknown) =>
          setError(describeError(e)),
        );
        return setPending({ kind: 'info', text: `Отдых ${sec} с запущен.`, transcript });
      }
      case 'next_exercise': {
        if (!workout) break;
        const next = workout.exercises.find((e) => e.sets.some((s) => !s.completed));
        void skipRest(account.actions, workout.id).catch(() => undefined);
        return setPending({
          kind: 'info',
          text: next
            ? `Дальше: ${names?.get(next.exerciseId) ?? next.exerciseId}.`
            : 'Все подходы выполнены.',
          transcript,
        });
      }
      case 'finish_workout':
        if (workout && onFinishRequested) {
          onFinishRequested();
          return setPending({
            kind: 'info',
            text: 'Оцени тяжесть и нажми «Завершить тренировку».',
            transcript,
          });
        }
        break;
      case 'log_food':
      case 'question':
        if (transcript) return openCoach(transcript);
        break;
      case 'unknown':
        break;
    }
    setPending({
      kind: 'info',
      text: 'Не понял команду. Попробуй: «жим 80 на 8», «отдых 2 минуты», «выпил 300 мл воды».',
      transcript,
    });
  };

  const confirm = async () => {
    if (!pending || pending.kind === 'info') return;
    setBusy(true);
    setError(null);
    try {
      if (pending.kind === 'set' && workout) {
        const p = pending.plan;
        await completeSet(
          account.actions,
          workout.id,
          p.setId,
          { weightKg: p.weightKg, reps: p.reps, durationSec: null },
          p.restSec,
        );
      } else if (pending.kind === 'water') {
        await addWater(account.actions, pending.ml);
      }
      setPending(null);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <VoiceButton screen={screen} onCommand={handle} disabled={busy} />
      {pending ? (
        <Card title={pending.kind === 'info' ? 'Голосовая команда' : 'Подтверди запись'}>
          {pending.transcript ? <Text style={t.caption}>«{pending.transcript}»</Text> : null}
          {pending.kind === 'set' ? (
            <Text style={t.bodyStrong}>
              {pending.plan.exerciseName}, подход {pending.plan.setNumber}:{' '}
              {pending.plan.weightKg !== null ? `${pending.plan.weightKg} кг × ` : ''}
              {pending.plan.reps}
            </Text>
          ) : pending.kind === 'water' ? (
            <Text style={t.bodyStrong}>Вода: {pending.ml} мл</Text>
          ) : (
            <Text style={t.body}>{pending.text}</Text>
          )}
          <Row>
            {pending.kind !== 'info' ? (
              <Button compact label="Записать" loading={busy} onPress={() => void confirm()} />
            ) : null}
            <Button
              compact
              kind="ghost"
              label={pending.kind === 'info' ? 'Закрыть' : 'Отмена'}
              disabled={busy}
              onPress={() => setPending(null)}
            />
          </Row>
          <ErrorText>{error}</ErrorText>
        </Card>
      ) : (
        <ErrorText>{error}</ErrorText>
      )}
    </>
  );
}
