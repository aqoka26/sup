import { estimateReadiness, sleepDurationMinutes, toLocalDate } from '@volt/calculations';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import {
  deleteSupplement,
  getRecovery,
  listSupplements,
  logSupplement,
  recentSupplements,
  saveRecovery,
} from '../src/core/progress/recovery';
import { useAccount, useLiveQuery } from '../src/state/AppProvider';
import { parseAmount } from '../src/ui/AmountEditor';
import { Button, Card, Chips, ErrorText, Field, Row, Screen } from '../src/ui/components';
import { RECOVERY_SCORE_LABELS } from '../src/ui/labels';
import { DateSwitcher } from '../src/ui/nutrition';
import { colors, spacing, t } from '../src/ui/theme';

type ScoreKey = keyof typeof RECOVERY_SCORE_LABELS;
const SCORES: ScoreKey[] = ['sleepQuality', 'fatigue', 'stress', 'soreness', 'readiness'];
const SCALE = (['1', '2', '3', '4', '5'] as const).map((v) => ({ value: v, label: v }));

const timeFmt = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });

/** Восстановление: самочувствие за день, сон, шаги, пульс и журнал добавок. Не медицинская оценка. */
export default function Recovery() {
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [date, setDate] = useState(today);
  const [scores, setScores] = useState<Partial<Record<ScoreKey, number | null>>>({});
  const [sleepH, setSleepH] = useState('');
  const [bed, setBed] = useState('');
  const [wake, setWake] = useState('');
  const [steps, setSteps] = useState('');
  const [hr, setHr] = useState('');
  const [notes, setNotes] = useState('');
  const [supName, setSupName] = useState('');
  const [supDose, setSupDose] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { data } = useLiveQuery(
    async (db) => ({
      entry: await getRecovery(db, date),
      supplements: (await listSupplements(db, 100)).filter((s) => s.localDate === date),
      recent: await recentSupplements(db),
    }),
    [date],
  );

  // Подставляем сохранённые значения дня при открытии и смене даты.
  const entry = data?.entry;
  useEffect(() => {
    setScores(entry ? Object.fromEntries(SCORES.map((k) => [k, entry[k]])) : {});
    setSleepH(
      entry?.sleepMinutes != null
        ? String(Math.round((entry.sleepMinutes / 60) * 10) / 10).replace('.', ',')
        : '',
    );
    setSteps(entry?.steps != null ? String(entry.steps) : '');
    setHr(entry?.restingHeartRate != null ? String(entry.restingHeartRate) : '');
    setNotes(entry?.notes ?? '');
    setBed('');
    setWake('');
  }, [entry?.id, date]);

  const fromTimes = bed && wake ? sleepDurationMinutes(bed, wake) : null;
  const sleepMinutes = fromTimes ?? (sleepH.trim() ? Math.round(parseAmount(sleepH) * 60) : null);
  const readiness = estimateReadiness({
    sleepMinutes: sleepMinutes !== null && Number.isFinite(sleepMinutes) ? sleepMinutes : null,
    sleepQuality: scores.sleepQuality ?? null,
    fatigue: scores.fatigue ?? null,
    stress: scores.stress ?? null,
    soreness: scores.soreness ?? null,
  });

  const save = async () => {
    setError(null);
    setNotice(null);
    if (sleepMinutes !== null && !(sleepMinutes >= 0 && sleepMinutes <= 1440))
      return setError('Сон: от 0 до 24 часов');
    if ((bed || wake) && fromTimes === null)
      return setError('Время сна в формате ЧЧ:ММ, например 23:30');
    const st = steps.trim() ? Number(steps.replace(/\s/g, '')) : null;
    if (st !== null && !(Number.isInteger(st) && st >= 0 && st <= 200_000))
      return setError('Шаги: целое число до 200 000');
    const pulse = hr.trim() ? Number(hr) : null;
    if (pulse !== null && !(Number.isInteger(pulse) && pulse >= 25 && pulse <= 220))
      return setError('Пульс: от 25 до 220');
    try {
      await saveRecovery(account.actions, date, {
        sleepQuality: scores.sleepQuality ?? null,
        fatigue: scores.fatigue ?? null,
        stress: scores.stress ?? null,
        soreness: scores.soreness ?? null,
        readiness: scores.readiness ?? null,
        notes: notes.trim() || null,
        sleepMinutes,
        steps: st,
        restingHeartRate: pulse,
        dataSources: ['manual'],
      });
      setNotice('Сохранено');
    } catch {
      setError('Не удалось сохранить');
    }
  };

  const addSupplement = async (name: string, dosage: string | null) => {
    setError(null);
    if (!name.trim()) return setError('Укажи название добавки');
    try {
      await logSupplement(account.actions, name.trim(), dosage);
      setSupName('');
      setSupDose('');
    } catch {
      setError('Не удалось записать добавку');
    }
  };

  return (
    <Screen edges={['bottom']}>
      <DateSwitcher date={date} today={today} onChange={(d) => d <= today && setDate(d)} />
      <Card title="Сон">
        <Row style={{ gap: spacing.sm }}>
          <View style={{ flex: 1 }}>
            <Field
              label="Лёг"
              value={bed}
              onChangeText={setBed}
              placeholder="23:30"
              keyboardType="numbers-and-punctuation"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Field
              label="Встал"
              value={wake}
              onChangeText={setWake}
              placeholder="07:15"
              keyboardType="numbers-and-punctuation"
            />
          </View>
        </Row>
        <Field
          label="Или часов сна"
          value={
            fromTimes !== null
              ? String(Math.round((fromTimes / 60) * 10) / 10).replace('.', ',')
              : sleepH
          }
          onChangeText={(v) => {
            setBed('');
            setWake('');
            setSleepH(v);
          }}
          keyboardType="decimal-pad"
          hint={
            entry?.dataSources.some((s) => s.startsWith('health_connect'))
              ? 'Часть данных за день — из Health Connect'
              : undefined
          }
        />
      </Card>
      <Card title="Самочувствие (1–5)">
        {SCORES.map((k) => (
          <View key={k} style={{ gap: spacing.xxs }}>
            <Text style={t.body}>{RECOVERY_SCORE_LABELS[k].label}</Text>
            <Text style={t.caption}>
              1 — {RECOVERY_SCORE_LABELS[k].low}, 5 — {RECOVERY_SCORE_LABELS[k].high}
            </Text>
            <Chips
              options={SCALE}
              value={
                scores[k] != null ? (String(scores[k]) as (typeof SCALE)[number]['value']) : null
              }
              onChange={(v) =>
                setScores((s) => ({ ...s, [k]: s[k] === Number(v) ? null : Number(v) }))
              }
            />
          </View>
        ))}
        {readiness !== null ? (
          <Text style={[t.bodyStrong, { color: colors.primary }]}>
            Ориентировочная готовность: {String(readiness).replace('.', ',')} из 5
          </Text>
        ) : null}
        <Text style={t.caption}>
          Это самооценка по твоим ответам, а не медицинский показатель. При плохом самочувствии
          снизь нагрузку, при тревожных симптомах обратись к врачу.
        </Text>
      </Card>
      <Card title="Активность">
        <Field label="Шаги" value={steps} onChangeText={setSteps} keyboardType="number-pad" />
        <Field
          label="Пульс в покое, уд/мин"
          value={hr}
          onChangeText={setHr}
          keyboardType="number-pad"
        />
        <Button
          compact
          kind="ghost"
          label="Импорт из Health Connect"
          onPress={() => router.push('/progress/health')}
        />
      </Card>
      <Field label="Заметки" value={notes} onChangeText={setNotes} />
      <ErrorText>{error}</ErrorText>
      {notice ? (
        <Text style={[t.caption, { color: colors.success }]} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}
      <Button label="Сохранить день" onPress={() => void save()} />

      <Card title="Спортивные добавки">
        <Text style={t.caption}>
          Добровольный журнал. Название и дозировку указываешь ты; приложение ничего не назначает.
        </Text>
        {data?.supplements.map((s) => (
          <Row key={s.id} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={[t.body, { flex: 1 }]}>
              {s.name}
              {s.dosage ? ` · ${s.dosage}` : ''} · {timeFmt.format(new Date(s.takenAt))}
            </Text>
            <Button
              compact
              kind="ghost"
              label="Удалить"
              onPress={() => void deleteSupplement(account.actions, s.id)}
            />
          </Row>
        ))}
        {date === today && data?.recent.length ? (
          <Row style={{ gap: spacing.xs, flexWrap: 'wrap' }}>
            {data.recent.map((r) => (
              <Button
                key={r.name}
                compact
                kind="secondary"
                label={`+ ${r.name}${r.dosage ? ` ${r.dosage}` : ''}`}
                onPress={() => void addSupplement(r.name, r.dosage)}
              />
            ))}
          </Row>
        ) : null}
        {date === today ? (
          <>
            <Field
              label="Название"
              value={supName}
              onChangeText={setSupName}
              placeholder="Например: креатин"
            />
            <Field
              label="Дозировка"
              value={supDose}
              onChangeText={setSupDose}
              placeholder="Например: 5 г"
            />
            <Button
              kind="secondary"
              label="Записать приём"
              onPress={() => void addSupplement(supName, supDose)}
            />
          </>
        ) : null}
      </Card>
    </Screen>
  );
}
