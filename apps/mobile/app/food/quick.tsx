import { toLocalDate } from '@volt/calculations';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { getMealTypes } from '../../src/core/nutrition/catalog';
import { quickAdd } from '../../src/core/nutrition/diary';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { parseAmount } from '../../src/ui/AmountEditor';
import { Button, Chips, ErrorText, Field, Screen } from '../../src/ui/components';
import { t } from '../../src/ui/theme';

/** Быстрое добавление калорий без продукта. БЖУ необязательны и остаются неизвестными, если пусты. */
export default function QuickAdd() {
  const params = useLocalSearchParams<{ meal?: string; date?: string }>();
  const account = useAccount();
  const date = params.date ?? toLocalDate(new Date(), account.actions.timeZone);
  const [meal, setMeal] = useState(params.meal ?? 'meal-breakfast');
  const [name, setName] = useState('');
  const [kcal, setKcal] = useState('');
  const [p, setP] = useState('');
  const [f, setF] = useState('');
  const [c, setC] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { data: meals } = useLiveQuery((db) => getMealTypes(db), []);

  const opt = (s: string) => (s.trim() ? parseAmount(s) : null);
  const save = async () => {
    setError(null);
    const macros = [opt(p), opt(f), opt(c)];
    if (macros.some((m) => m !== null && !(m >= 0 && m <= 1000)))
      return setError('БЖУ — число от 0 до 1000 г или пусто');
    try {
      await quickAdd(account.actions, {
        name,
        calories: parseAmount(kcal),
        proteinG: macros[0] ?? null,
        fatG: macros[1] ?? null,
        carbsG: macros[2] ?? null,
        mealTypeId: meal,
        localDate: date,
      });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось добавить');
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Chips
        options={(meals ?? []).map((m) => ({ value: m.id, label: m.name }))}
        value={meal}
        onChange={setMeal}
      />
      <Field label="Калории" value={kcal} onChangeText={setKcal} keyboardType="number-pad" />
      <Field
        label="Название (необязательно)"
        value={name}
        onChangeText={setName}
        placeholder="Например: обед в кафе"
      />
      <Field label="Белки, г" value={p} onChangeText={setP} keyboardType="decimal-pad" />
      <Field label="Жиры, г" value={f} onChangeText={setF} keyboardType="decimal-pad" />
      <Field label="Углеводы, г" value={c} onChangeText={setC} keyboardType="decimal-pad" />
      <Text style={t.caption}>
        Пустые поля не считаются нулём: в итогах дня они будут отмечены как неизвестные.
      </Text>
      <ErrorText>{error}</ErrorText>
      <Button label="Добавить" onPress={() => void save()} disabled={!kcal.trim()} />
    </Screen>
  );
}
