import { isValidGtin, normalizeBarcode } from '@volt/calculations';
import { ALLERGEN_CODES, type AllergenCode, type NutrientsFull } from '@volt/types';
import { userProductDataSchema } from '@volt/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { deleteUserProduct, saveUserProduct } from '../../src/core/nutrition/barcode';
import { listUserProducts } from '../../src/core/nutrition/catalog';
import { useAccount } from '../../src/state/AppProvider';
import { parseAmount } from '../../src/ui/AmountEditor';
import { Button, Card, Chips, ErrorText, Field, Screen } from '../../src/ui/components';
import { ALLERGEN_LABELS } from '../../src/ui/labels';
import { t } from '../../src/ui/theme';

const FIELDS: readonly { key: keyof NutrientsFull; label: string }[] = [
  { key: 'calories', label: 'Калории, ккал' },
  { key: 'proteinG', label: 'Белки, г' },
  { key: 'fatG', label: 'Жиры, г' },
  { key: 'saturatedFatG', label: 'в т. ч. насыщенные, г' },
  { key: 'carbsG', label: 'Углеводы, г' },
  { key: 'sugarG', label: 'в т. ч. сахара, г' },
  { key: 'fiberG', label: 'Клетчатка, г' },
  { key: 'saltG', label: 'Соль, г' },
];

const ERRORS: Record<string, string> = {
  MACROS_EXCEED_100G: 'Сумма белков, жиров и углеводов на 100 г не может быть больше 100 г',
  SUGAR_EXCEEDS_CARBS: 'Сахаров не может быть больше, чем углеводов',
  SATURATED_EXCEEDS_FAT: 'Насыщенных жиров не может быть больше, чем жиров',
  GTIN_INVALID: 'Штрихкод с неверной контрольной цифрой',
};

const str = (v: number | null | undefined) =>
  v === null || v === undefined ? '' : String(v).replace('.', ',');

/** Создание и правка своего продукта (значения на 100 г или 100 мл, как на этикетке). */
export default function ProductForm() {
  const params = useLocalSearchParams<{ id?: string; gtin?: string; name?: string }>();
  const account = useAccount();
  const [name, setName] = useState(params.name ?? '');
  const [brand, setBrand] = useState('');
  const [gtin, setGtin] = useState(params.gtin ? params.gtin.replace(/^0/, '') : '');
  const [baseUnit, setBaseUnit] = useState<'g' | 'ml'>('g');
  const [serving, setServing] = useState('');
  const [density, setDensity] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [allergens, setAllergens] = useState<AllergenCode[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params.id) return;
    void listUserProducts(account.db).then((list) => {
      const p = list.find((x) => x.id === params.id);
      if (!p) return;
      setName(p.name);
      setBrand(p.brand ?? '');
      setGtin(p.gtin14 ? p.gtin14.replace(/^0/, '') : '');
      setBaseUnit(p.baseUnit);
      setServing(str(p.servingSize));
      setDensity(str(p.densityGPerMl));
      setValues(Object.fromEntries(FIELDS.map((f) => [f.key, str(p.nutrition[f.key])])));
      setAllergens(p.allergens);
    });
  }, [account.db, params.id]);

  const num = (s: string | undefined) => (s && s.trim() ? parseAmount(s) : null);

  const save = async () => {
    setError(null);
    const digits = gtin.replace(/\D/g, '');
    const barcode = digits ? normalizeBarcode(digits) : null;
    if (digits && (!barcode || !isValidGtin(digits))) return setError(ERRORS.GTIN_INVALID!);
    const data = {
      name: name.trim(),
      brand: brand.trim() || null,
      gtin14: barcode?.gtin14 ?? null,
      baseUnit,
      servingSize: num(serving),
      densityGPerMl: num(density),
      nutrition: Object.fromEntries(
        FIELDS.map((f) => [f.key, num(values[f.key])]),
      ) as unknown as NutrientsFull,
      allergens,
      source: 'user_input' as const,
    };
    const parsed = userProductDataSchema.safeParse(data);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return setError(
        (issue && ERRORS[issue.message]) ??
          (issue?.path[0] === 'name'
            ? 'Укажи название'
            : 'Проверь значения: на 100 г — от 0 до 100 г, калории до 950'),
      );
    }
    if (parsed.data.nutrition.calories === null) return setError('Укажи хотя бы калории');
    try {
      await saveUserProduct(account.actions, parsed.data, params.id);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить');
    }
  };

  const remove = async () => {
    if (!params.id) return;
    await deleteUserProduct(account.actions, params.id);
    router.back();
  };

  return (
    <Screen edges={['bottom']}>
      <Field label="Название" value={name} onChangeText={setName} />
      <Field label="Бренд (необязательно)" value={brand} onChangeText={setBrand} />
      <Field
        label="Штрихкод (необязательно)"
        value={gtin}
        onChangeText={setGtin}
        keyboardType="number-pad"
      />
      <Chips
        options={[
          { value: 'g', label: 'На 100 г' },
          { value: 'ml', label: 'На 100 мл' },
        ]}
        value={baseUnit}
        onChange={setBaseUnit}
      />
      <Card title={baseUnit === 'ml' ? 'Пищевая ценность на 100 мл' : 'Пищевая ценность на 100 г'}>
        {FIELDS.map((f) => (
          <Field
            key={f.key}
            label={f.label}
            value={values[f.key] ?? ''}
            onChangeText={(v) => setValues((s) => ({ ...s, [f.key]: v }))}
            keyboardType="decimal-pad"
          />
        ))}
        <Text style={t.caption}>
          Оставь поле пустым, если значения нет на этикетке — оно не будет считаться нулём.
        </Text>
      </Card>
      <Field
        label={`Порция, ${baseUnit === 'ml' ? 'мл' : 'г'} (необязательно)`}
        value={serving}
        onChangeText={setServing}
        keyboardType="decimal-pad"
      />
      <Field
        label="Плотность, г/мл (необязательно)"
        value={density}
        onChangeText={setDensity}
        keyboardType="decimal-pad"
        hint="Нужна только для пересчёта граммов в миллилитры. Без неё пересчёт не выполняется."
      />
      <Text style={t.label}>АЛЛЕРГЕНЫ</Text>
      <Chips
        multiple
        options={ALLERGEN_CODES.map((a) => ({ value: a, label: ALLERGEN_LABELS[a] }))}
        value={allergens}
        onChange={(a) =>
          setAllergens((s) => (s.includes(a) ? s.filter((x) => x !== a) : [...s, a]))
        }
      />
      <ErrorText>{error}</ErrorText>
      <Button label="Сохранить продукт" onPress={() => void save()} />
      {params.id ? (
        <Button kind="danger" label="Удалить продукт" onPress={() => void remove()} />
      ) : null}
    </Screen>
  );
}
