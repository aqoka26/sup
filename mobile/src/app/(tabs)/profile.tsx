import React, { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { Button, Card, Chip, ChipRow, Empty, Screen, SectionTitle, Stat } from '@/components/ui';
import { LineChart, type Point } from '@/components/charts';
import { ACTIVITY_LABELS, GOAL_LABELS, bmi, bmiLabel, type Goal } from '@/lib/nutrition';
import { deleteLocalPhoto, pickImage, savePhotoLocally } from '@/lib/photo';
import { LIFT_LABELS, useApp, type Lift, type Measurement } from '@/store/AppStore';
import { colors, font, radius, spacing } from '@/theme';

type Period = 'week' | 'month' | 'year';
const PERIOD_DAYS: Record<Period, number> = { week: 7, month: 31, year: 366 };
const PERIOD_LABEL: Record<Period, string> = { week: 'Неделя', month: 'Месяц', year: 'Год' };

type Metric = keyof Omit<Measurement, 'id' | 'measured_on'> | `lift_${Lift}` | 'tonnage';
const METRICS: { id: Metric; label: string; unit: string }[] = [
  { id: 'weight_kg', label: 'Вес', unit: 'кг' },
  { id: 'body_fat_pct', label: '% жира', unit: '%' },
  { id: 'chest_cm', label: 'Грудь', unit: 'см' },
  { id: 'waist_cm', label: 'Талия', unit: 'см' },
  { id: 'hips_cm', label: 'Бёдра', unit: 'см' },
  { id: 'biceps_cm', label: 'Бицепс', unit: 'см' },
  { id: 'forearm_cm', label: 'Предплечье', unit: 'см' },
  { id: 'quads_cm', label: 'Квадрицепс', unit: 'см' },
  { id: 'calves_cm', label: 'Икры', unit: 'см' },
  { id: 'lift_bench', label: 'Жим 1ПМ', unit: 'кг' },
  { id: 'lift_squat', label: 'Присед 1ПМ', unit: 'кг' },
  { id: 'lift_deadlift', label: 'Тяга 1ПМ', unit: 'кг' },
  { id: 'tonnage', label: 'Тоннаж', unit: 'кг' },
];

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });

export default function ProfileScreen() {
  const app = useApp();
  const { profile, bmr, tdee, targets, measurements, strength, workouts, photos, latestMeasurement, latestLift } = app;
  const [period, setPeriod] = useState<Period>('month');
  const [metric, setMetric] = useState<Metric>('weight_kg');

  const bmiValue = bmi(profile.weightKg, profile.heightCm);

  const points: Point[] = useMemo(() => {
    const since = Date.now() - PERIOD_DAYS[period] * 86400_000;
    if (metric === 'tonnage') {
      return [...workouts]
        .filter((w) => Date.parse(w.started_at) >= since)
        .reverse()
        .map((w) => ({ label: shortDate(w.started_at), value: w.tonnage_kg }));
    }
    if (metric.startsWith('lift_')) {
      const lift = metric.slice(5) as Lift;
      return strength
        .filter((s) => s.lift === lift && Date.parse(s.recorded_on) >= since)
        .map((s) => ({ label: shortDate(s.recorded_on), value: s.one_rm_kg }));
    }
    const key = metric as keyof Omit<Measurement, 'id' | 'measured_on'>;
    return measurements
      .filter((m) => m[key] != null && Date.parse(m.measured_on) >= since)
      .map((m) => ({ label: shortDate(m.measured_on), value: m[key] as number }));
  }, [metric, period, measurements, strength, workouts]);

  const metricInfo = METRICS.find((m) => m.id === metric)!;

  const setGoal = (goal: Goal) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    app.updateProfile({ goal });
  };

  const addPhoto = async (source: 'camera' | 'library') => {
    const uri = await pickImage(source);
    if (!uri) return;
    app.addPhoto(await savePhotoLocally(uri));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const first = photos[0];
  const last = photos.length > 1 ? photos[photos.length - 1] : undefined;

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View>
          <Text style={font.h1}>{profile.name}</Text>
          <Text style={font.caption}>
            {app.age} лет · {profile.heightCm} см · {ACTIVITY_LABELS[profile.activity].toLowerCase()}
          </Text>
        </View>
        <Pressable onPress={() => router.push('/edit-profile')} hitSlop={10}>
          <Ionicons name="settings-outline" size={24} color={colors.text} />
        </Pressable>
      </View>

      {/* ── Ассистент цели ── */}
      <Card>
        <Text style={font.overline}>Ассистент цели</Text>
        <View style={{ flexDirection: 'row', backgroundColor: colors.elevated, borderRadius: 12, padding: 4 }}>
          {(Object.keys(GOAL_LABELS) as Goal[]).map((g) => (
            <Pressable
              key={g}
              onPress={() => setGoal(g)}
              style={{
                flex: 1,
                paddingVertical: 10,
                borderRadius: 10,
                alignItems: 'center',
                backgroundColor: profile.goal === g ? colors.accent : 'transparent',
              }}
            >
              <Text style={{ fontWeight: '800', color: profile.goal === g ? colors.accentText : colors.text, fontSize: 13 }}>
                {GOAL_LABELS[g]}
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Stat label="BMR" value={bmr} unit="ккал" />
          <Stat label="TDEE" value={tdee} unit="ккал" />
          <Stat label="Цель" value={targets.calories} unit="ккал" color={colors.accent} />
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Stat label="Белки" value={targets.protein} unit="г" color={colors.protein} />
          <Stat label="Жиры" value={targets.fats} unit="г" color={colors.fats} />
          <Stat label="Углеводы" value={targets.carbs} unit="г" color={colors.carbs} />
        </View>
        <Text style={font.caption}>
          Формула Миффлина–Сан Жеора × коэффициент активности.{' '}
          {profile.goal === 'cut'
            ? 'Дефицит ~17%, белок 2 г/кг.'
            : profile.goal === 'bulk'
              ? 'Профицит +300 ккал, белок 1.8 г/кг.'
              : 'Поддержание, белок 2 г/кг.'}
        </Text>
      </Card>

      {/* ── Характеристики ── */}
      <SectionTitle title="Характеристики" action="+ Замер" onAction={() => router.push('/measurements')} />
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Stat label="Вес" value={profile.weightKg} unit="кг" />
          <Stat label="Жир" value={latestMeasurement?.body_fat_pct ?? '—'} unit={latestMeasurement?.body_fat_pct ? '%' : ''} />
          <Stat label="ИМТ" value={bmiValue} />
        </View>
        <Text style={font.caption}>ИМТ: {bmiLabel(bmiValue)}</Text>
        {latestMeasurement ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {METRICS.slice(2, 9).map((m) => {
              const v = latestMeasurement[m.id as keyof Measurement];
              return (
                <View key={m.id} style={{ backgroundColor: colors.elevated, borderRadius: 10, padding: 8, minWidth: '30%', flexGrow: 1 }}>
                  <Text style={font.caption}>{m.label}</Text>
                  <Text style={font.h3}>{v ?? '—'} <Text style={font.caption}>см</Text></Text>
                </View>
              );
            })}
          </View>
        ) : (
          <Text style={font.caption}>Добавь первый замер объёмов, чтобы видеть динамику.</Text>
        )}
      </Card>

      <Card>
        <Text style={font.overline}>Силовые рекорды · 1ПМ</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {(Object.keys(LIFT_LABELS) as Lift[]).map((l) => (
            <Stat key={l} label={LIFT_LABELS[l]} value={latestLift(l) ?? '—'} unit={latestLift(l) ? 'кг' : ''} color={colors.accent} />
          ))}
        </View>
        <Text style={font.caption}>Обновляются автоматически по тренировкам (формула Эпли) или вручную в замерах.</Text>
      </Card>

      {/* ── Графики ── */}
      <SectionTitle title="Прогресс" />
      <ChipRow>
        {METRICS.map((m) => (
          <Chip key={m.id} label={m.label} active={metric === m.id} onPress={() => setMetric(m.id)} />
        ))}
      </ChipRow>
      <Card>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {(Object.keys(PERIOD_DAYS) as Period[]).map((p) => (
            <Chip key={p} label={PERIOD_LABEL[p]} active={period === p} onPress={() => setPeriod(p)} color={colors.protein} />
          ))}
        </View>
        <LineChart data={points} unit={metricInfo.unit} />
      </Card>

      {/* ── Фото До / После ── */}
      <SectionTitle title="Фото прогресса" />
      {first && last ? (
        <Card>
          <Text style={font.overline}>До / После</Text>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {[first, last].map((p, i) => (
              <View key={p.id} style={{ flex: 1, gap: 4 }}>
                <Image source={{ uri: p.local_uri }} style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: 12 }} contentFit="cover" />
                <Text style={[font.h3, { color: i ? colors.accent : colors.text }]}>{i ? 'После' : 'До'}</Text>
                <Text style={font.caption}>
                  {shortDate(p.taken_on)} · {p.weight_kg ?? '—'} кг
                </Text>
              </View>
            ))}
          </View>
          {first.weight_kg && last.weight_kg ? (
            <Text style={[font.body, { color: colors.accent, fontWeight: '800' }]}>
              Изменение: {last.weight_kg - first.weight_kg > 0 ? '+' : ''}
              {Math.round((last.weight_kg - first.weight_kg) * 10) / 10} кг
            </Text>
          ) : null}
        </Card>
      ) : null}
      {photos.length === 0 ? <Empty icon="images-outline" text="Фото хранятся только на телефоне. Делай снимок раз в 2 недели при одинаковом свете." /> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
        {[...photos].reverse().map((p) => (
          <Pressable
            key={p.id}
            onLongPress={() =>
              Alert.alert('Удалить фото?', shortDate(p.taken_on), [
                { text: 'Отмена' },
                {
                  text: 'Удалить',
                  style: 'destructive',
                  onPress: () => {
                    deleteLocalPhoto(p.local_uri);
                    app.removePhoto(p.id);
                  },
                },
              ])
            }
          >
            <Image source={{ uri: p.local_uri }} style={{ width: 110, height: 146, borderRadius: radius.input }} contentFit="cover" />
            <Text style={[font.caption, { marginTop: 4 }]}>
              {shortDate(p.taken_on)} · {p.weight_kg ?? '—'} кг
            </Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button title="Сделать фото" icon="camera" variant="secondary" onPress={() => void addPhoto('camera')} style={{ flex: 1 }} />
        <Button title="Из галереи" icon="images" variant="secondary" onPress={() => void addPhoto('library')} style={{ flex: 1 }} />
      </View>
    </Screen>
  );
}
