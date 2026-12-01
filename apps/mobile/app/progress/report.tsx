import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { describeError } from '../../src/core/api/client';
import {
  progressReport,
  SUFFICIENCY_TEXT,
  type ProgressReportResult,
} from '../../src/core/ai/analyzers';
import { useAccount } from '../../src/state/AppProvider';
import { Button, Card, Chips, ErrorText, Screen } from '../../src/ui/components';
import { colors, t } from '../../src/ui/theme';

const PERIODS = [
  { value: '7', label: 'Неделя' },
  { value: '30', label: 'Месяц' },
  { value: '90', label: '3 месяца' },
];
const signed = (v: number, unit: string) => `${v > 0 ? '+' : ''}${v} ${unit}`;

/** ИИ-отчёт о прогрессе: цифры считает сервер, модель описывает тенденции и предлагает шаги. */
export default function ProgressReportScreen() {
  const account = useAccount();
  const [period, setPeriod] = useState<'7' | '30' | '90'>('30');
  const [result, setResult] = useState<ProgressReportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      // Сначала отправляем свежие записи, чтобы сервер считал по актуальным данным.
      account.store.bus.emit('sync');
      setResult(await progressReport(account.api, Number(period) as 7 | 30 | 90));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const d = result?.data;
  const r = result?.report;
  return (
    <Screen edges={['bottom']}>
      <Text style={t.caption}>
        Отчёт строится по весу, замерам, тренировкам, питанию и (если разрешено) сну. Это не
        медицинская оценка.
      </Text>
      <Chips options={PERIODS} value={period} onChange={(v) => setPeriod(v as '7' | '30' | '90')} />
      <Button
        label={result ? 'Обновить отчёт' : 'Составить отчёт'}
        loading={busy}
        onPress={() => void run()}
      />
      {busy ? <Text style={t.caption}>Обычно 20–60 секунд.</Text> : null}
      <ErrorText>{error}</ErrorText>

      {d && r && result ? (
        <>
          <Text
            style={[
              t.bodyStrong,
              { color: r.dataSufficiency === 'sufficient' ? colors.primary : colors.warning },
            ]}
          >
            {SUFFICIENCY_TEXT[r.dataSufficiency]}
          </Text>
          <Card title={`${d.period.from} — ${d.period.to}`}>
            <Text style={t.body}>
              Вес:{' '}
              {d.weight.last !== null
                ? `${d.weight.last} кг${d.weight.change !== null ? ` (${signed(d.weight.change, 'кг')})` : ''}`
                : 'нет замеров'}
              {d.weight.perWeek !== null ? ` · ${signed(d.weight.perWeek, 'кг/нед')}` : ''}
            </Text>
            {d.waist.change !== null ? (
              <Text style={t.body}>Талия: {signed(d.waist.change, 'см')}</Text>
            ) : null}
            <Text style={t.body}>
              Тренировок: {d.training.workouts} · рабочих подходов {d.training.workingSets}
              {d.training.tonnageKg ? ` · тоннаж ${d.training.tonnageKg} кг` : ''}
              {d.training.personalRecords ? ` · рекордов ${d.training.personalRecords}` : ''}
            </Text>
            <Text style={t.body}>
              Питание: {d.nutrition.daysLogged} дн. с записями
              {d.nutrition.avgCalories !== null
                ? ` · в среднем ${d.nutrition.avgCalories} ккал, белок ${d.nutrition.avgProteinG ?? '—'} г`
                : ''}
              {d.nutrition.targetCalories !== null ? ` (норма ${d.nutrition.targetCalories})` : ''}
            </Text>
            {d.recovery?.avgSleepMinutes != null ? (
              <Text style={t.body}>
                Сон в среднем: {Math.floor(d.recovery.avgSleepMinutes / 60)} ч{' '}
                {d.recovery.avgSleepMinutes % 60} мин
              </Text>
            ) : null}
          </Card>
          <Card>
            <Text style={t.body}>{r.summary}</Text>
          </Card>
          {[
            ['Тенденции', r.trends],
            ['Что получается', r.positives],
            ['На что обратить внимание', r.concerns],
          ].map(([title, items]) =>
            (items as string[]).length ? (
              <Card key={title as string} title={title as string}>
                {(items as string[]).map((x) => (
                  <Text key={x} style={t.body}>
                    • {x}
                  </Text>
                ))}
              </Card>
            ) : null,
          )}
          {r.suggestions.length ? (
            <Card title="Что можно поменять">
              {r.suggestions.map((s) => (
                <Text key={s.text} style={t.body}>
                  • {s.text}
                  <Text style={t.caption}>{`\n  ${s.rationale}`}</Text>
                </Text>
              ))}
            </Card>
          ) : null}
          {result.suggestedCalories !== null && r.calorieAdjustmentPct !== null ? (
            <Card title="Норма калорий">
              <Text style={t.body}>
                Предлагается {signed(r.calorieAdjustmentPct, '%')}: {result.suggestedCalories} ккал
                в день. Тренер пересчитает БЖУ, а применишь норму ты.
              </Text>
              <Button
                kind="secondary"
                label="Обсудить с тренером"
                onPress={() =>
                  router.push({
                    pathname: '/coach/[id]',
                    params: {
                      id: 'new',
                      prompt: `По отчёту о прогрессе предлагается норма ${result.suggestedCalories} ккал. Пересчитай БЖУ и предложи новую норму.`,
                    },
                  })
                }
              />
            </Card>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
