import { toLocalDate } from '@volt/calculations';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { describeError } from '../../src/core/api/client';
import {
  analyzeFridgePhoto,
  fridgeRecipes,
  mergeProducts,
  type FridgeAnalysis,
} from '../../src/core/ai/analyzers';
import { logPlanMeal } from '../../src/core/ai/plans';
import { useAccount } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, Field, Row, Screen } from '../../src/ui/components';
import { colors, spacing, t } from '../../src/ui/theme';

const MAX_SIDE = 1600;
const MEALS: Record<string, string> = {
  breakfast: 'Завтрак',
  lunch: 'Обед',
  dinner: 'Ужин',
  snack: 'Перекус',
};

/**
 * «Умный холодильник»: продукты с фото или списком → пользователь подтверждает → рецепты
 * только из подтверждённого. Свежесть и безопасность продуктов по фото не оцениваются.
 */
export default function Fridge() {
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [products, setProducts] = useState<string[]>([]);
  /** Продукты с фото, которые модель распознала неуверенно: пользователь должен их подтвердить. */
  const [unsure, setUnsure] = useState<Set<string>>(new Set());
  const [input, setInput] = useState('');
  const [result, setResult] = useState<FridgeAnalysis | null>(null);
  const [busy, setBusy] = useState<'photo' | 'recipes' | null>(null);
  const [logged, setLogged] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const photo = async (source: 'camera' | 'library') => {
    setError(null);
    if (source === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) throw new Error('Нет доступа к камере — разреши его в настройках');
    }
    const opts: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images'],
      quality: 1,
      exif: false,
    };
    const res =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync(opts)
        : await ImagePicker.launchImageLibraryAsync(opts);
    const asset = res.canceled ? null : res.assets[0];
    if (!asset) return;
    setBusy('photo');
    try {
      const ctx = ImageManipulator.manipulate(asset.uri);
      if (Math.max(asset.width, asset.height) > MAX_SIDE)
        ctx.resize(asset.width >= asset.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
      const out = await (
        await ctx.renderAsync()
      ).saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.8,
      });
      const file = new File(out.uri);
      const r = await analyzeFridgePhoto(account.api, await file.bytes());
      file.delete();
      setProducts((cur) => mergeProducts(cur, r.products.map((p) => p.name).join('\n')));
      setUnsure(new Set(r.products.filter((p) => p.needsConfirmation).map((p) => p.name)));
      setResult(r);
      setLogged(new Set());
    } finally {
      setBusy(null);
    }
  };

  const recipes = async () => {
    setBusy('recipes');
    setError(null);
    try {
      setResult(await fridgeRecipes(account.api, products));
      setUnsure(new Set());
      setLogged(new Set());
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = (name: string) => {
    setProducts((cur) => cur.filter((p) => p !== name));
    setUnsure((s) => {
      const n = new Set(s);
      n.delete(name);
      return n;
    });
  };
  const confirm = (name: string) =>
    setUnsure((s) => {
      const n = new Set(s);
      n.delete(name);
      return n;
    });

  return (
    <Screen edges={['bottom']}>
      <Text style={t.caption}>
        Сфотографируй холодильник или перечисли продукты. Проверь список — рецепты будут только из
        него. Свежесть и безопасность продуктов по фото не определяются.
      </Text>
      <Row style={{ flexWrap: 'wrap' }}>
        <Button
          compact
          label="Сфотографировать"
          loading={busy === 'photo'}
          disabled={busy !== null}
          onPress={() => void photo('camera').catch((e: unknown) => setError(describeError(e)))}
        />
        <Button
          compact
          kind="secondary"
          label="Из галереи"
          disabled={busy !== null}
          onPress={() => void photo('library').catch((e: unknown) => setError(describeError(e)))}
        />
      </Row>
      {busy === 'photo' ? (
        <Text style={t.caption}>Распознаю продукты и подбираю рецепты, до минуты…</Text>
      ) : null}
      <Field
        label="Добавить продукты"
        value={input}
        onChangeText={(v) => setInput(v.slice(0, 500))}
        placeholder="Яйца, помидоры, сыр"
        onSubmitEditing={() => {
          setProducts((cur) => mergeProducts(cur, input));
          setInput('');
        }}
      />
      {input.trim() ? (
        <Button
          compact
          kind="secondary"
          label="Добавить"
          onPress={() => {
            setProducts((cur) => mergeProducts(cur, input));
            setInput('');
          }}
        />
      ) : null}

      {products.length ? (
        <Card title={`Продукты (${products.length})`}>
          {products.map((p) => (
            <Row key={p} style={{ justifyContent: 'space-between' }}>
              <Text style={[t.body, { flex: 1 }, unsure.has(p) && { color: colors.warning }]}>
                {p}
                {unsure.has(p) ? ' — проверь' : ''}
              </Text>
              {unsure.has(p) ? (
                <Button compact kind="ghost" label="Есть" onPress={() => confirm(p)} />
              ) : null}
              <Button compact kind="ghost" label="Убрать" onPress={() => remove(p)} />
            </Row>
          ))}
          <Button
            label={result ? 'Пересчитать рецепты по списку' : 'Подобрать рецепты'}
            loading={busy === 'recipes'}
            disabled={busy !== null || unsure.size > 0}
            onPress={() => void recipes()}
          />
          {unsure.size ? (
            <Text style={t.caption}>
              Сначала подтверди или убери продукты, помеченные «проверь».
            </Text>
          ) : null}
        </Card>
      ) : null}
      <ErrorText>{error}</ErrorText>

      {result ? (
        <>
          {result.warnings.map((w) => (
            <Text key={w} style={[t.caption, { color: colors.warning }]}>
              ⚠ {w}
            </Text>
          ))}
          {result.remaining?.calories != null ? (
            <Text style={t.caption}>Осталось на сегодня: {result.remaining.calories} ккал</Text>
          ) : null}
          {result.recipes.map((r, i) => (
            <Card key={`${r.name}-${i}`} title={`${MEALS[r.meal]}: ${r.name}`}>
              <Text style={t.body}>
                {r.calories} ккал · Б {r.proteinG} · Ж {r.fatG} · У {r.carbsG}
                {r.timeMin ? ` · ${r.timeMin} мин` : ''}
              </Text>
              {r.fitsRemaining === false ? (
                <Text style={[t.caption, { color: colors.warning }]}>
                  Больше остатка дневной нормы
                </Text>
              ) : null}
              <View style={{ gap: spacing.xxs }}>
                {r.ingredients.map((x) => (
                  <Text key={x.name} style={t.bodySecondary}>
                    • {x.name} — {x.grams} г
                  </Text>
                ))}
              </View>
              {r.missingIngredients.length ? (
                <Text style={t.caption}>Не хватает: {r.missingIngredients.join(', ')}</Text>
              ) : null}
              {r.steps.map((s, k) => (
                <Text key={s} style={t.body}>
                  {k + 1}. {s}
                </Text>
              ))}
              <Text style={t.caption}>КБЖУ — расчёт модели, а не измерение.</Text>
              <Button
                compact
                kind="secondary"
                disabled={logged.has(i)}
                label={logged.has(i) ? 'Записано' : 'Записать в дневник'}
                onPress={() =>
                  void logPlanMeal(account.actions, r, today).then(
                    () => setLogged((s) => new Set(s).add(i)),
                    (e: unknown) => setError(describeError(e)),
                  )
                }
              />
            </Card>
          ))}
          {result.notes ? <Text style={t.caption}>{result.notes}</Text> : null}
        </>
      ) : null}
    </Screen>
  );
}
