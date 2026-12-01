import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import type { AiProgramDraft } from '@volt/validation';
import { describeError } from '../../src/core/api/client';
import {
  generateProgramDraft,
  saveProgramDraft,
  type ProgramDraftResult,
} from '../../src/core/ai/plans';
import { getProfile } from '../../src/core/data/queries';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, Chips, ErrorText, Field, Row, Screen } from '../../src/ui/components';
import { DIFFICULTY_LABELS, GOAL_LABELS } from '../../src/ui/labels';
import { colors, spacing, t } from '../../src/ui/theme';

const DAYS = ['2', '3', '4', '5', '6'].map((d) => ({ value: d, label: d }));
const MINUTES = ['30', '45', '60', '75', '90'].map((d) => ({ value: d, label: `${d} мин` }));

/** ИИ составляет программу из упражнений каталога; пользователь проверяет, правит и сохраняет. */
export default function GenerateProgram() {
  const account = useAccount();
  const { data: profile } = useLiveQuery((db) => getProfile(db), []);
  const [days, setDays] = useState<string | null>(null);
  const [minutes, setMinutes] = useState<string | null>(null);
  const [wishes, setWishes] = useState('');
  const [result, setResult] = useState<ProgramDraftResult | null>(null);
  const [busy, setBusy] = useState<'gen' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const daysValue = days ?? String(profile?.trainingDaysPerWeek ?? 3);
  const minutesValue = minutes ?? String(profile?.sessionDurationMin ?? 60);

  const generate = async () => {
    setBusy('gen');
    setError(null);
    try {
      setResult(
        await generateProgramDraft(account.api, {
          daysPerWeek: Number(daysValue),
          sessionMin: Number(minutesValue),
          ...(wishes.trim() ? { wishes: wishes.trim() } : {}),
        }),
      );
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const edit = (fn: (d: AiProgramDraft) => AiProgramDraft) =>
    setResult((r) => (r ? { ...r, draft: fn(r.draft) } : r));

  const save = async () => {
    if (!result) return;
    setBusy('save');
    setError(null);
    try {
      const p = await saveProgramDraft(account.api, account.db, result.draft);
      account.store.bus.emit('sync');
      router.replace(`/programs/${p.id}`);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const d = result?.draft;
  return (
    <Screen edges={['bottom']}>
      <Text style={t.caption}>
        Программа составляется только из упражнений каталога, подходящих под твоё место и
        оборудование из анкеты. Травмы и ограничения из профиля учитываются.
      </Text>
      <Text style={t.label}>ДНЕЙ В НЕДЕЛЮ</Text>
      <Chips options={DAYS} value={daysValue} onChange={setDays} />
      <Text style={t.label}>ДЛИТЕЛЬНОСТЬ ТРЕНИРОВКИ</Text>
      <Chips options={MINUTES} value={minutesValue} onChange={setMinutes} />
      <Field
        label="Пожелания (необязательно)"
        value={wishes}
        onChangeText={(v) => setWishes(v.slice(0, 500))}
        placeholder="Например: больше спины, без становой"
      />
      <Button
        label={d ? 'Составить заново' : 'Составить программу'}
        kind={d ? 'secondary' : 'primary'}
        loading={busy === 'gen'}
        disabled={busy !== null}
        onPress={() => void generate()}
      />
      {busy === 'gen' ? <Text style={t.caption}>Обычно это занимает 20–40 секунд.</Text> : null}
      <ErrorText>{error}</ErrorText>

      {d && result ? (
        <>
          <Field
            label="Название"
            value={d.name}
            onChangeText={(v) => edit((x) => ({ ...x, name: v.slice(0, 120) }))}
          />
          <Text style={t.caption}>
            {d.days.length} дн./нед. · {d.durationWeeks} нед. · {DIFFICULTY_LABELS[d.level]} ·{' '}
            {GOAL_LABELS[d.goalType]}
          </Text>
          {d.description ? <Text style={t.bodySecondary}>{d.description}</Text> : null}
          {result.dropped.length ? (
            <Text style={[t.caption, { color: colors.warning }]}>
              Убрано упражнений вне каталога или повторов: {result.dropped.length}
            </Text>
          ) : null}
          {d.days.map((day, di) => (
            <Card key={di} title={day.name}>
              {day.exercises.map((e, ei) => (
                <Row
                  key={`${e.exerciseId}-${ei}`}
                  style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}
                >
                  <View style={{ flex: 1, gap: spacing.xxs }}>
                    <Text style={t.body}>{result.exerciseNames[e.exerciseId] ?? e.exerciseId}</Text>
                    <Text style={t.caption}>
                      {e.sets} × {e.repMin === e.repMax ? e.repMin : `${e.repMin}–${e.repMax}`}
                      {e.targetRir !== null
                        ? ` · RIR ${e.targetRir}`
                        : e.targetRpe !== null
                          ? ` · RPE ${e.targetRpe}`
                          : ''}
                      {` · отдых ${e.restSec} с`}
                    </Text>
                    {e.notes ? <Text style={t.caption}>{e.notes}</Text> : null}
                  </View>
                  {day.exercises.length > 1 ? (
                    <Button
                      compact
                      kind="ghost"
                      label="Убрать"
                      onPress={() =>
                        edit((x) => ({
                          ...x,
                          days: x.days.map((dd, j) =>
                            j === di
                              ? { ...dd, exercises: dd.exercises.filter((_, k) => k !== ei) }
                              : dd,
                          ),
                        }))
                      }
                    />
                  ) : null}
                </Row>
              ))}
            </Card>
          ))}
          {d.progressionRules.length ? (
            <Card title="Прогрессия">
              {d.progressionRules.map((r) => (
                <Text key={r} style={t.body}>
                  • {r}
                </Text>
              ))}
            </Card>
          ) : null}
          {d.safetyNotes.length ? (
            <Card title="Безопасность">
              {d.safetyNotes.map((r) => (
                <Text key={r} style={t.body}>
                  • {r}
                </Text>
              ))}
            </Card>
          ) : null}
          <Button
            label="Сохранить в мои программы"
            loading={busy === 'save'}
            disabled={busy !== null || !d.name.trim()}
            onPress={() => void save()}
          />
        </>
      ) : null}
    </Screen>
  );
}
