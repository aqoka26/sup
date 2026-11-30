import { toLocalDate } from '@volt/calculations';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { describeError } from '../../src/core/api/client';
import {
  analyzeFoodPhoto,
  draftFromVision,
  saveVisionDrafts,
  setDraftGrams,
  type VisionDraft,
  type VisionMode,
} from '../../src/core/ai/vision';
import { getMealTypes } from '../../src/core/nutrition/catalog';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, Chips, ErrorText, Field, Row, Screen } from '../../src/ui/components';
import { colors, radii, spacing, t } from '../../src/ui/theme';

const MODES = [
  { value: 'plate', label: 'Блюдо на тарелке' },
  { value: 'label', label: 'Этикетка' },
] as const;
const CONFIDENCE: Record<string, string> = {
  high: 'высокая',
  medium: 'средняя',
  low: 'низкая',
  insufficient: 'недостаточно данных',
};
const MAX_SIDE = 1280;

const numText = (v: number | null) => (v === null ? '' : String(v));
const parseNum = (s: string): number | null => {
  const v = Number(s.replace(',', '.').trim());
  return s.trim() === '' || !Number.isFinite(v) ? null : v;
};

/** Фото → оценка КБЖУ → проверка и правка пользователем → запись в дневник. */
export default function FoodPhoto() {
  const params = useLocalSearchParams<{ meal?: string; date?: string }>();
  const account = useAccount();
  const date = params.date ?? toLocalDate(new Date(), account.actions.timeZone);
  const [meal, setMeal] = useState(params.meal ?? 'meal-breakfast');
  const [mode, setMode] = useState<VisionMode>('plate');
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<VisionDraft[] | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: meals } = useLiveQuery((db) => getMealTypes(db), []);

  const pick = async (source: 'camera' | 'library') => {
    setError(null);
    try {
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted)
          throw new Error('Нет доступа к камере — разреши его в настройках телефона');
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
      const ctx = ImageManipulator.manipulate(asset.uri);
      if (Math.max(asset.width, asset.height) > MAX_SIDE)
        ctx.resize(asset.width >= asset.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
      const out = await (
        await ctx.renderAsync()
      ).saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
      setPreview(out.uri);
      setDrafts(null);
      setReason(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось получить фото');
    }
  };

  const analyze = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const bytes = await new File(preview).bytes();
      const res = await analyzeFoodPhoto(account.api, bytes, mode, note);
      setDrafts(res.items.map(draftFromVision));
      setReason(
        res.items.length ? null : (res.unrecognized_reason ?? 'На фото не удалось распознать еду'),
      );
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const update = (i: number, fn: (d: VisionDraft) => VisionDraft) =>
    setDrafts((list) => list?.map((d, j) => (j === i ? fn(d) : d)) ?? null);

  const save = async () => {
    if (!drafts?.length) return;
    setBusy(true);
    setError(null);
    try {
      await saveVisionDrafts(account.actions, drafts, { localDate: date, mealTypeId: meal });
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Chips options={MODES} value={mode} onChange={(v) => setMode(v)} />
      <Text style={t.caption}>
        {mode === 'plate'
          ? 'Оценка по фото приблизительная: масса и калорийность — диапазон, а не измерение.'
          : 'Сфотографируй таблицу пищевой ценности ровно и при хорошем свете.'}
      </Text>
      <Row>
        <Button compact label="Камера" onPress={() => void pick('camera')} />
        <Button compact kind="secondary" label="Галерея" onPress={() => void pick('library')} />
      </Row>
      {preview ? (
        <>
          <Image
            source={{ uri: preview }}
            style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: radii.card }}
            resizeMode="cover"
            accessibilityLabel="Выбранное фото"
          />
          <Field
            label="Уточнение (необязательно)"
            value={note}
            onChangeText={(v) => setNote(v.slice(0, 300))}
            placeholder="Например: порция около 300 г, жарено на масле"
          />
          {drafts === null ? (
            <Button label="Распознать" loading={busy} onPress={() => void analyze()} />
          ) : null}
        </>
      ) : null}
      <ErrorText>{error}</ErrorText>
      {reason ? (
        <Card>
          <Text style={t.body}>{reason}</Text>
        </Card>
      ) : null}

      {drafts?.map((d, i) => (
        <Card
          key={i}
          title={`Блюдо ${i + 1}`}
          right={
            <Button
              compact
              kind="ghost"
              label="Убрать"
              onPress={() => setDrafts((list) => list?.filter((_, j) => j !== i) ?? null)}
            />
          }
        >
          <Text
            style={[
              t.caption,
              { color: d.confidence === 'high' ? colors.success : colors.warning },
            ]}
          >
            Уверенность: {CONFIDENCE[d.confidence]}
            {d.isEstimate ? ' · оценка' : ''}
            {d.calorieRange
              ? ` · ${Math.round(d.calorieRange.min)}–${Math.round(d.calorieRange.max)} ккал`
              : ''}
          </Text>
          <Field
            label="Название"
            value={d.name}
            onChangeText={(v) => update(i, (x) => ({ ...x, name: v }))}
          />
          <Field
            label="Масса, г"
            keyboardType="decimal-pad"
            value={numText(d.grams)}
            onChangeText={(v) => update(i, (x) => setDraftGrams(x, parseNum(v)))}
            hint={d.per100 ? 'КБЖУ пересчитываются по значениям на 100 г с этикетки' : undefined}
          />
          <Row>
            {(
              [
                ['calories', 'Ккал'],
                ['proteinG', 'Белки'],
                ['fatG', 'Жиры'],
                ['carbsG', 'Углеводы'],
              ] as const
            ).map(([k, label]) => (
              <View key={k} style={{ flex: 1 }}>
                <Field
                  label={label}
                  keyboardType="decimal-pad"
                  value={numText(d[k])}
                  placeholder="?"
                  onChangeText={(v) =>
                    update(i, (x) => ({ ...x, [k]: parseNum(v), per100: null, base: null }))
                  }
                />
              </View>
            ))}
          </Row>
          {d.allergens.length ? (
            <Text style={[t.caption, { color: colors.warning }]}>
              Возможные аллергены (не подтверждено): {d.allergens.join(', ')}
            </Text>
          ) : null}
          {[...d.warnings, ...d.questions].map((w) => (
            <Text key={w} style={t.caption}>
              • {w}
            </Text>
          ))}
        </Card>
      ))}

      {drafts?.length ? (
        <Card title="Куда записать">
          <Chips
            options={(meals ?? []).map((m) => ({ value: m.id, label: m.name }))}
            value={meal}
            onChange={setMeal}
          />
          <Text style={t.caption}>{date}</Text>
          <Button label="Записать в дневник" loading={busy} onPress={() => void save()} />
          <Button
            kind="ghost"
            label="Распознать заново"
            disabled={busy}
            onPress={() => void analyze()}
          />
        </Card>
      ) : null}
      <Text style={[t.caption, { paddingTop: spacing.sm }]}>
        Фото отправляется на сервер только для распознавания и не сохраняется.
      </Text>
    </Screen>
  );
}
