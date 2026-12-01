import { addDays, toLocalDate } from '@volt/calculations';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { describeError } from '../../src/core/api/client';
import {
  generateMealPlan,
  loadLastMealPlan,
  logPlanMeal,
  saveLastMealPlan,
  type MealPlanResult,
} from '../../src/core/ai/plans';
import { useAccount } from '../../src/state/AppProvider';
import { Button, Card, Chips, ErrorText, Field, Row, Screen } from '../../src/ui/components';
import { colors, spacing, t } from '../../src/ui/theme';

const MEALS: Record<string, string> = {
  breakfast: 'Завтрак',
  lunch: 'Обед',
  dinner: 'Ужин',
  snack: 'Перекус',
};
const DAYS = ['1', '3', '7'].map((d) => ({ value: d, label: d === '1' ? 'На день' : `${d} дн.` }));
const pct = (v: number | null) => (v === null ? '' : `${v > 0 ? '+' : ''}${Math.round(v * 100)}%`);

/** ИИ-меню под норму КБЖУ: суммы считает сервер, любое блюдо можно записать в дневник. */
export default function MealPlan() {
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [days, setDays] = useState('1');
  const [wishes, setWishes] = useState('');
  const [result, setResult] = useState<MealPlanResult | null>(null);
  const [day, setDay] = useState(1);
  const [busy, setBusy] = useState(false);
  const [logged, setLogged] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'menu' | 'shopping'>('menu');

  useEffect(() => {
    void loadLastMealPlan(account.db).then((p) => p && setResult(p));
  }, [account.db]);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await generateMealPlan(account.api, {
        days: Number(days),
        ...(wishes.trim() ? { wishes: wishes.trim() } : {}),
      });
      setResult(r);
      setDay(1);
      setLogged(new Set());
      await saveLastMealPlan(account.db, r);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const current = result?.plan.days.find((d) => d.day === day) ?? result?.plan.days[0];
  const totals = result?.dayTotals.find((d) => d.day === current?.day);

  return (
    <Screen edges={['bottom']}>
      <Text style={t.caption}>
        Меню учитывает твою норму, аллергии и ограничения из профиля. КБЖУ блюд — расчёт, а не
        измерение.
      </Text>
      <Chips options={DAYS} value={days} onChange={setDays} />
      <Field
        label="Пожелания (необязательно)"
        value={wishes}
        onChangeText={(v) => setWishes(v.slice(0, 500))}
        placeholder="Например: без готовки утром, бюджетно"
      />
      <Button
        label={result ? 'Составить новое меню' : 'Составить меню'}
        kind={result ? 'secondary' : 'primary'}
        loading={busy}
        onPress={() => void generate()}
      />
      {busy ? <Text style={t.caption}>Меню на неделю может составляться до минуты.</Text> : null}
      <ErrorText>{error}</ErrorText>

      {result && current ? (
        <>
          {result.warnings.map((w) => (
            <Text key={w} style={[t.caption, { color: colors.warning }]}>
              ⚠ {w}
            </Text>
          ))}
          {result.plan.allergenWarnings.length ? (
            <Text style={[t.caption, { color: colors.warning }]}>
              Аллергены в меню: {result.plan.allergenWarnings.join(', ')}
            </Text>
          ) : null}
          <Chips
            options={[
              { value: 'menu', label: 'Меню' },
              { value: 'shopping', label: 'Покупки' },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === 'shopping' ? (
            <Card title="Список покупок">
              {result.shoppingList.map((i) => (
                <Row key={i.name} style={{ justifyContent: 'space-between' }}>
                  <Text style={t.body}>{i.name}</Text>
                  <Text style={t.bodySecondary}>{i.grams} г</Text>
                </Row>
              ))}
            </Card>
          ) : (
            <>
              {result.plan.days.length > 1 ? (
                <Chips
                  options={result.plan.days.map((d) => ({
                    value: String(d.day),
                    label: `День ${d.day}`,
                  }))}
                  value={String(current.day)}
                  onChange={(v) => setDay(Number(v))}
                />
              ) : null}
              {totals ? (
                <Card>
                  <Text style={t.bodyStrong}>
                    {totals.calories} ккал · Б {totals.proteinG} · Ж {totals.fatG} · У{' '}
                    {totals.carbsG}
                  </Text>
                  {result.target ? (
                    <Text style={t.caption}>
                      Норма {result.target.calories} ккал, отклонение {pct(totals.calorieDeviation)}
                    </Text>
                  ) : null}
                </Card>
              ) : null}
              {current.meals.map((m, i) => {
                const key = `${current.day}-${i}`;
                const date = addDays(today, current.day - 1);
                return (
                  <Card key={key} title={`${MEALS[m.meal]}: ${m.name}`}>
                    <Text style={t.body}>
                      {Math.round(m.calories)} ккал · Б {m.proteinG} · Ж {m.fatG} · У {m.carbsG}
                    </Text>
                    <View style={{ gap: spacing.xxs }}>
                      {m.ingredients.map((x) => (
                        <Text key={x.name} style={t.bodySecondary}>
                          • {x.name} — {x.grams} г
                        </Text>
                      ))}
                    </View>
                    {m.substitutions.length ? (
                      <Text style={t.caption}>Замены: {m.substitutions.join('; ')}</Text>
                    ) : null}
                    <Button
                      compact
                      kind="secondary"
                      disabled={logged.has(key)}
                      label={logged.has(key) ? 'Записано' : `Записать в дневник (${date})`}
                      onPress={() =>
                        void logPlanMeal(account.actions, m, date).then(
                          () => setLogged((s) => new Set(s).add(key)),
                          (e: unknown) => setError(describeError(e)),
                        )
                      }
                    />
                  </Card>
                );
              })}
              {result.plan.notes ? <Text style={t.caption}>{result.plan.notes}</Text> : null}
            </>
          )}
        </>
      ) : null}
    </Screen>
  );
}
