import { round, toLocalDate } from '@volt/calculations';
import type {
  ActivityLevel,
  BmrSex,
  ExperienceLevel,
  GoalType,
  NutritionTargets,
  TrainingLocation,
} from '@volt/types';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import {
  completeOnboarding,
  isMinor,
  ONBOARDING_ERROR_TEXT,
  planFromAnswers,
  validateBody,
  type OnboardingAnswers,
  type OnboardingError,
} from '../src/core/data/onboarding';
import { getProfile } from '../src/core/data/queries';
import { useAccount, useLiveQuery } from '../src/state/AppProvider';
import {
  Button,
  Card,
  Chips,
  ErrorText,
  Field,
  ProgressBar,
  Row,
  Screen,
} from '../src/ui/components';
import {
  ACTIVITY_LABELS,
  EQUIPMENT_OPTIONS,
  EXPERIENCE_LABELS,
  GOAL_LABELS,
  LOCATION_LABELS,
  options,
  PLAN_NOTE_TEXT,
  SEX_LABELS,
} from '../src/ui/labels';
import { colors, spacing, t } from '../src/ui/theme';

const STEPS = [
  'О себе',
  'Параметры',
  'Цель',
  'Тренировки',
  'Питание и здоровье',
  'Твой план',
] as const;

/** «82,5» → 82.5; пустая строка или мусор → NaN. */
function num(s: string): number {
  const v = Number(s.replace(',', '.').trim());
  return s.trim() === '' ? Number.NaN : v;
}

function tags(s: string): string[] {
  return [
    ...new Set(
      s
        .split(/[,;\n]/)
        .map((x) => x.trim())
        .filter(Boolean)
        .map((x) => x.slice(0, 60)),
    ),
  ].slice(0, 50);
}

function toggle<T>(list: readonly T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}

export default function Onboarding() {
  const account = useAccount();
  const profile = useLiveQuery((db) => getProfile(db), []);
  const today = toLocalDate(new Date(), account.actions.timeZone);

  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [sex, setSex] = useState<BmrSex | null>(null);
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [targetWeight, setTargetWeight] = useState('');
  const [goal, setGoal] = useState<GoalType | null>(null);
  const [activity, setActivity] = useState<ActivityLevel | null>(null);
  const [experience, setExperience] = useState<ExperienceLevel | null>(null);
  const [contraindicated, setContraindicated] = useState(false);
  const [location, setLocation] = useState<TrainingLocation | null>(null);
  const [equipment, setEquipment] = useState<string[]>([]);
  const [days, setDays] = useState<string | null>(null);
  const [duration, setDuration] = useState<string | null>(null);
  const [foodPrefs, setFoodPrefs] = useState('');
  const [allergies, setAllergies] = useState('');
  const [restrictions, setRestrictions] = useState('');
  const [injuries, setInjuries] = useState('');
  const [sleep, setSleep] = useState('8');
  const [targets, setTargets] = useState<Record<keyof NutritionTargets, string> | null>(null);
  const [errors, setErrors] = useState<OnboardingError[]>([]);
  const [stepError, setStepError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const answers: OnboardingAnswers | null = useMemo(() => {
    if (!sex || !goal || !activity || !experience || !location || !days || !duration) return null;
    const target = targetWeight.trim() ? num(targetWeight) : null;
    const sleepH = sleep.trim() ? num(sleep) : null;
    return {
      displayName: name,
      birthDate: birthDate.trim(),
      sex,
      heightCm: num(height),
      weightKg: round(num(weight), 1),
      targetWeightKg: target === null ? null : round(target, 1),
      activity,
      experience,
      goal,
      location,
      equipment,
      daysPerWeek: Number(days),
      sessionDurationMin: Number(duration),
      foodPreferences: tags(foodPrefs),
      allergies: tags(allergies),
      dietaryRestrictions: tags(restrictions),
      injuries: tags(injuries),
      sleepTargetHours: sleepH !== null && sleepH >= 3 && sleepH <= 14 ? sleepH : null,
      unitSystem: 'metric',
      deficitContraindicated: contraindicated,
    };
  }, [
    name,
    birthDate,
    sex,
    height,
    weight,
    targetWeight,
    activity,
    experience,
    goal,
    location,
    equipment,
    days,
    duration,
    foodPrefs,
    allergies,
    restrictions,
    injuries,
    sleep,
    contraindicated,
  ]);

  const plan = useMemo(() => {
    if (!answers || validateBody(answers, today).length) return null;
    return planFromAnswers(answers, today);
  }, [answers, today]);

  const bodyErrors = () =>
    validateBody(
      {
        displayName: name,
        birthDate: birthDate.trim(),
        heightCm: num(height),
        weightKg: num(weight),
        targetWeightKg: targetWeight.trim() ? num(targetWeight) : null,
      },
      today,
    );

  const next = () => {
    setStepError(null);
    if (step === 0) {
      const errs = bodyErrors().filter((e) =>
        ['NAME_REQUIRED', 'BIRTH_DATE_INVALID', 'TOO_YOUNG', 'AGE_OUT_OF_RANGE'].includes(e),
      );
      setErrors(errs);
      if (errs.length) return;
      if (!sex) return setStepError('Выбери вариант для расчёта нормы калорий');
    }
    if (step === 1) {
      const errs = bodyErrors();
      setErrors(errs);
      if (errs.length) return;
    }
    if (step === 2 && (!goal || !activity || !experience))
      return setStepError('Выбери цель, активность и опыт');
    if (step === 3 && (!location || !days || !duration))
      return setStepError('Выбери место, количество дней и длительность');
    if (step === 4 && plan) {
      setTargets({
        calories: String(plan.targets.calories),
        proteinG: String(plan.targets.proteinG),
        fatG: String(plan.targets.fatG),
        carbsG: String(plan.targets.carbsG),
        waterMl: String(plan.targets.waterMl),
      });
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };

  const save = async () => {
    if (!answers || !plan || !targets || !profile.data) return;
    const final: NutritionTargets = {
      calories: Math.round(num(targets.calories)),
      proteinG: Math.round(num(targets.proteinG)),
      fatG: Math.round(num(targets.fatG)),
      carbsG: Math.round(num(targets.carbsG)),
      waterMl: Math.round(num(targets.waterMl)),
    };
    if (!(final.calories >= 800 && final.calories <= 8000))
      return setStepError('Калории: от 800 до 8000');
    if (![final.proteinG, final.fatG, final.carbsG].every((g) => g >= 0 && g <= 1200))
      return setStepError('Проверь значения БЖУ');
    if (!(final.waterMl >= 0 && final.waterMl <= 10000)) return setStepError('Вода: до 10 000 мл');
    setSaving(true);
    setStepError(null);
    try {
      await completeOnboarding(account.actions, profile.data.id, answers, final, plan);
      router.replace('/(tabs)');
    } catch (e) {
      setStepError(
        e instanceof Error ? `Не удалось сохранить: ${e.message}` : 'Не удалось сохранить',
      );
    } finally {
      setSaving(false);
    }
  };

  const err = (e: OnboardingError) => (errors.includes(e) ? ONBOARDING_ERROR_TEXT[e] : null);
  const minor = /^\d{4}-\d{2}-\d{2}$/.test(birthDate.trim()) && isMinor(birthDate.trim(), today);

  return (
    <Screen edges={['top', 'bottom']}>
      <View style={{ gap: spacing.xs }}>
        <Text style={t.label}>
          ШАГ {step + 1} ИЗ {STEPS.length}
        </Text>
        <ProgressBar value={step + 1} max={STEPS.length} label="Прогресс анкеты" />
        <Text style={t.h1}>{STEPS[step]}</Text>
      </View>

      {step === 0 ? (
        <>
          <Field
            label="Имя или псевдоним"
            value={name}
            onChangeText={setName}
            autoComplete="name"
            error={err('NAME_REQUIRED')}
          />
          <Field
            label="Дата рождения"
            value={birthDate}
            onChangeText={setBirthDate}
            placeholder="1995-05-20"
            keyboardType="numbers-and-punctuation"
            error={err('BIRTH_DATE_INVALID') ?? err('TOO_YOUNG') ?? err('AGE_OUT_OF_RANGE')}
            hint="Формат ГГГГ-ММ-ДД"
          />
          <Text style={t.label}>ПАРАМЕТР ДЛЯ ФОРМУЛЫ ОБМЕНА ВЕЩЕСТВ</Text>
          <Chips options={options(SEX_LABELS)} value={sex} onChange={setSex} />
          <Text style={t.caption}>
            Нужен только для формулы Миффлина — Сан Жеора, по которой считается расход энергии.
          </Text>
          {minor ? (
            <Text style={[t.body, { color: colors.warning }]}>
              До 18 лет приложение не назначает дефицит калорий и программы для похудения.
            </Text>
          ) : null}
        </>
      ) : null}

      {step === 1 ? (
        <>
          <Field
            label="Рост, см"
            value={height}
            onChangeText={setHeight}
            keyboardType="decimal-pad"
            error={err('HEIGHT_OUT_OF_RANGE')}
          />
          <Field
            label="Текущий вес, кг"
            value={weight}
            onChangeText={setWeight}
            keyboardType="decimal-pad"
            error={err('WEIGHT_OUT_OF_RANGE')}
          />
          <Field
            label="Желаемый вес, кг (необязательно)"
            value={targetWeight}
            onChangeText={setTargetWeight}
            keyboardType="decimal-pad"
            error={err('TARGET_WEIGHT_OUT_OF_RANGE')}
          />
        </>
      ) : null}

      {step === 2 ? (
        <>
          <Text style={t.label}>ЦЕЛЬ</Text>
          <Chips options={options(GOAL_LABELS)} value={goal} onChange={setGoal} />
          <Text style={t.label}>ПОВСЕДНЕВНАЯ АКТИВНОСТЬ</Text>
          <Chips options={options(ACTIVITY_LABELS)} value={activity} onChange={setActivity} />
          <Text style={t.label}>ТРЕНИРОВОЧНЫЙ ОПЫТ</Text>
          <Chips options={options(EXPERIENCE_LABELS)} value={experience} onChange={setExperience} />
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={[t.body, { flex: 1 }]}>Врач не рекомендует мне снижать калорийность</Text>
            <Switch
              accessibilityLabel="Есть противопоказания к дефициту калорий"
              value={contraindicated}
              onValueChange={setContraindicated}
              trackColor={{ true: colors.primary, false: colors.surfaceSecondary }}
            />
          </Row>
        </>
      ) : null}

      {step === 3 ? (
        <>
          <Text style={t.label}>ГДЕ ТРЕНИРУЕШЬСЯ</Text>
          <Chips options={options(LOCATION_LABELS)} value={location} onChange={setLocation} />
          <Text style={t.label}>ОБОРУДОВАНИЕ</Text>
          <Chips
            multiple
            options={EQUIPMENT_OPTIONS.map((e) => ({ value: e, label: e }))}
            value={equipment}
            onChange={(v) => setEquipment((l) => toggle(l, v))}
          />
          <Text style={t.label}>ДНЕЙ В НЕДЕЛЮ</Text>
          <Chips
            options={['1', '2', '3', '4', '5', '6', '7'].map((d) => ({ value: d, label: d }))}
            value={days}
            onChange={setDays}
          />
          <Text style={t.label}>ДЛИТЕЛЬНОСТЬ ТРЕНИРОВКИ</Text>
          <Chips
            options={['30', '45', '60', '75', '90', '120'].map((d) => ({
              value: d,
              label: `${d} мин`,
            }))}
            value={duration}
            onChange={setDuration}
          />
        </>
      ) : null}

      {step === 4 ? (
        <>
          <Field
            label="Пищевые предпочтения"
            value={foodPrefs}
            onChangeText={setFoodPrefs}
            hint="Через запятую, например: рыба, овощи"
          />
          <Field
            label="Аллергии"
            value={allergies}
            onChangeText={setAllergies}
            hint="Через запятую"
          />
          <Field
            label="Ограничения питания"
            value={restrictions}
            onChangeText={setRestrictions}
            hint="Например: вегетарианство, без лактозы"
          />
          <Field
            label="Травмы и противопоказания"
            value={injuries}
            onChangeText={setInjuries}
            hint="Через запятую — учтём при подборе упражнений"
          />
          <Field
            label="Цель сна, часов"
            value={sleep}
            onChangeText={setSleep}
            keyboardType="decimal-pad"
          />
        </>
      ) : null}

      {step === 5 && plan && targets ? (
        <>
          <Card title="Расчёт">
            <Text style={t.bodySecondary}>
              Обмен веществ в покое: {plan.bmr} ккал · расход за день: {plan.tdee} ккал · ИМТ:{' '}
              {plan.bmi.toFixed(1)}
            </Text>
            {plan.notes.map((n) => (
              <Text key={n} style={t.caption}>
                {PLAN_NOTE_TEXT[n]}
              </Text>
            ))}
            {plan.macrosConstrained ? (
              <Text style={t.caption}>БЖУ скорректированы, чтобы уложиться в калорийность.</Text>
            ) : null}
          </Card>
          <Card title="Нормы на день">
            <Text style={t.caption}>Можно изменить любое значение.</Text>
            <Field
              label="Калории, ккал"
              value={targets.calories}
              onChangeText={(v) => setTargets({ ...targets, calories: v })}
              keyboardType="number-pad"
            />
            <Row>
              <View style={{ flex: 1 }}>
                <Field
                  label="Белки, г"
                  value={targets.proteinG}
                  onChangeText={(v) => setTargets({ ...targets, proteinG: v })}
                  keyboardType="number-pad"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Field
                  label="Жиры, г"
                  value={targets.fatG}
                  onChangeText={(v) => setTargets({ ...targets, fatG: v })}
                  keyboardType="number-pad"
                />
              </View>
              <View style={{ flex: 1 }}>
                <Field
                  label="Углев., г"
                  value={targets.carbsG}
                  onChangeText={(v) => setTargets({ ...targets, carbsG: v })}
                  keyboardType="number-pad"
                />
              </View>
            </Row>
            <Field
              label="Вода, мл"
              value={targets.waterMl}
              onChangeText={(v) => setTargets({ ...targets, waterMl: v })}
              keyboardType="number-pad"
            />
          </Card>
          <Text style={t.caption}>
            Это стартовая оценка, а не медицинская рекомендация. При заболеваниях согласуй питание с
            врачом.
          </Text>
        </>
      ) : null}

      <ErrorText>{stepError}</ErrorText>
      <Row>
        {step > 0 ? (
          <View style={{ flex: 1 }}>
            <Button
              label="Назад"
              kind="secondary"
              onPress={() => setStep((s) => s - 1)}
              disabled={saving}
            />
          </View>
        ) : null}
        <View style={{ flex: 2 }}>
          {step < STEPS.length - 1 ? (
            <Button label="Далее" onPress={next} />
          ) : (
            <Button
              label="Сохранить план"
              onPress={() => void save()}
              loading={saving}
              disabled={!profile.data}
            />
          )}
        </View>
      </Row>
    </Screen>
  );
}
