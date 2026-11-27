import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ageFromBirthYear,
  bmi,
  bmr,
  sumMacros,
  targetMacros,
  tdee,
  type Activity,
  type Goal,
  type Macros,
  type Sex,
  GOAL_LABELS,
} from '@/lib/nutrition';
import { deleteRow, insertRow, kvGet, kvSet, scheduleSync, selectAll, sync, today, uuid } from '@/lib/db';
import { programForDay } from '@/data/exercises';

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export const MEAL_LABELS: Record<Meal, string> = {
  breakfast: 'Завтрак',
  lunch: 'Обед',
  dinner: 'Ужин',
  snack: 'Перекус',
};

export interface Profile {
  name: string;
  sex: Sex;
  birthYear: number;
  heightCm: number;
  weightKg: number;
  activity: Activity;
  goal: Goal;
  experience: 'beginner' | 'intermediate' | 'advanced';
  place: 'gym' | 'home' | 'outdoor';
  injuries: string;
  waterGoalMl: number;
}

export const DEFAULT_PROFILE: Profile = {
  name: 'Атлет',
  sex: 'male',
  birthYear: 1996,
  heightCm: 180,
  weightKg: 78,
  activity: 'moderate',
  goal: 'recomp',
  experience: 'intermediate',
  place: 'gym',
  injuries: '',
  waterGoalMl: 2500,
};

export interface FoodEntry extends Macros {
  id: string;
  eaten_on: string;
  meal: Meal;
  name: string;
  barcode: string | null;
  grams: number;
  source: string | null;
  created_at: string;
}

export interface WorkoutSet {
  exerciseId: string;
  exerciseName: string;
  weight: number;
  reps: number;
  done: boolean;
}

export interface WorkoutSession {
  id: string;
  title: string;
  started_at: string;
  finished_at: string | null;
  tonnage_kg: number;
  sets: WorkoutSet[];
}

export interface Measurement {
  id: string;
  measured_on: string;
  weight_kg: number | null;
  body_fat_pct: number | null;
  chest_cm: number | null;
  waist_cm: number | null;
  hips_cm: number | null;
  biceps_cm: number | null;
  forearm_cm: number | null;
  quads_cm: number | null;
  calves_cm: number | null;
}

export type Lift = 'bench' | 'squat' | 'deadlift';
export const LIFT_LABELS: Record<Lift, string> = { bench: 'Жим лёжа', squat: 'Приседания', deadlift: 'Становая тяга' };

export interface StrengthRecord {
  id: string;
  lift: Lift;
  one_rm_kg: number;
  recorded_on: string;
}

export interface ProgressPhoto {
  id: string;
  taken_on: string;
  weight_kg: number | null;
  local_uri: string;
  note: string | null;
}

interface State {
  profile: Profile;
  food: FoodEntry[]; // last 60 days
  waterToday: number;
  workouts: WorkoutSession[];
  measurements: Measurement[];
  strength: StrengthRecord[];
  photos: ProgressPhoto[];
}

function load(): State {
  const since = today(new Date(Date.now() - 60 * 86400_000));
  const water = selectAll<{ total: number | null }>(
    'SELECT SUM(amount_ml) AS total FROM water_logs WHERE logged_on = ?',
    today(),
  )[0];
  return {
    profile: { ...DEFAULT_PROFILE, ...kvGet<Partial<Profile>>('profile', {}) },
    food: selectAll<FoodEntry>('SELECT * FROM food_entries WHERE eaten_on >= ? ORDER BY created_at', since),
    waterToday: water?.total ?? 0,
    workouts: selectAll<Omit<WorkoutSession, 'sets'> & { sets: string }>(
      'SELECT * FROM workout_sessions ORDER BY started_at DESC LIMIT 200',
    ).map((w) => ({ ...w, sets: JSON.parse(w.sets) as WorkoutSet[] })),
    measurements: selectAll<Measurement>('SELECT * FROM body_measurements ORDER BY measured_on'),
    strength: selectAll<StrengthRecord>('SELECT * FROM strength_records ORDER BY recorded_on'),
    photos: selectAll<ProgressPhoto>('SELECT * FROM progress_photos ORDER BY taken_on'),
  };
}

function profileToRemote(p: Profile) {
  return {
    name: p.name,
    sex: p.sex,
    birth_year: p.birthYear,
    height_cm: p.heightCm,
    weight_kg: p.weightKg,
    activity_level: p.activity,
    goal: p.goal,
    experience_level: p.experience,
    training_place: p.place,
    injuries: p.injuries,
    water_goal_ml: p.waterGoalMl,
  };
}

function useAppState() {
  const [state, setState] = useState<State>(load);
  const reload = useCallback(() => setState(load()), []);

  useEffect(() => {
    void sync();
  }, []);

  const { profile } = state;
  const age = ageFromBirthYear(profile.birthYear);
  const bmrValue = bmr(profile.sex, profile.weightKg, profile.heightCm, age);
  const tdeeValue = tdee(bmrValue, profile.activity);
  const targets = targetMacros(tdeeValue, profile.weightKg, profile.goal);

  const day = today();
  const foodToday = useMemo(() => state.food.filter((f) => f.eaten_on === day), [state.food, day]);
  const consumed = useMemo(() => sumMacros(foodToday), [foodToday]);
  const remaining: Macros = {
    calories: targets.calories - consumed.calories,
    protein: Math.round((targets.protein - consumed.protein) * 10) / 10,
    fats: Math.round((targets.fats - consumed.fats) * 10) / 10,
    carbs: Math.round((targets.carbs - consumed.carbs) * 10) / 10,
  };

  const updateProfile = useCallback((patch: Partial<Profile>) => {
    setState((s) => {
      const next = { ...s.profile, ...patch };
      kvSet('profile', next);
      kvSet('profile_remote', profileToRemote(next));
      kvSet('profile_dirty', true);
      scheduleSync();
      return { ...s, profile: next };
    });
  }, []);

  const addFood = useCallback(
    (entry: Omit<FoodEntry, 'id' | 'eaten_on' | 'created_at'> & { eaten_on?: string }) => {
      insertRow('food_entries', {
        id: uuid(),
        eaten_on: entry.eaten_on ?? today(),
        meal: entry.meal,
        name: entry.name,
        barcode: entry.barcode,
        grams: entry.grams,
        calories: entry.calories,
        protein: entry.protein,
        fats: entry.fats,
        carbs: entry.carbs,
        source: entry.source,
        created_at: new Date().toISOString(),
      });
      reload();
    },
    [reload],
  );

  const removeFood = useCallback(
    (id: string) => {
      deleteRow('food_entries', id);
      reload();
    },
    [reload],
  );

  const addWater = useCallback(
    (ml: number) => {
      insertRow('water_logs', { id: uuid(), logged_on: today(), amount_ml: ml, created_at: new Date().toISOString() });
      reload();
    },
    [reload],
  );

  const saveWorkout = useCallback(
    (w: Omit<WorkoutSession, 'id'>) => {
      insertRow('workout_sessions', {
        id: uuid(),
        title: w.title,
        started_at: w.started_at,
        finished_at: w.finished_at,
        tonnage_kg: w.tonnage_kg,
        sets: JSON.stringify(w.sets),
      });
      reload();
    },
    [reload],
  );

  const addMeasurement = useCallback(
    (m: Omit<Measurement, 'id' | 'measured_on'>) => {
      insertRow('body_measurements', { id: uuid(), measured_on: today(), ...m });
      if (m.weight_kg) updateProfile({ weightKg: m.weight_kg });
      reload();
    },
    [reload, updateProfile],
  );

  const addStrength = useCallback(
    (lift: Lift, oneRm: number) => {
      insertRow('strength_records', { id: uuid(), lift, one_rm_kg: oneRm, recorded_on: today() });
      reload();
    },
    [reload],
  );

  const addPhoto = useCallback(
    (localUri: string, note?: string) => {
      insertRow('progress_photos', {
        id: uuid(),
        taken_on: today(),
        weight_kg: state.profile.weightKg,
        local_uri: localUri,
        note: note ?? null,
      });
      reload();
    },
    [reload, state.profile.weightKg],
  );

  const removePhoto = useCallback(
    (id: string) => {
      deleteRow('progress_photos', id);
      reload();
    },
    [reload],
  );

  const latestMeasurement = state.measurements[state.measurements.length - 1];
  const latestLift = (lift: Lift) => [...state.strength].reverse().find((s) => s.lift === lift)?.one_rm_kg ?? null;

  /** Snapshot sent to the AI coach with every message (matches the server's placeholders). */
  const coachContext = useCallback(() => {
    const recent = state.workouts.slice(0, 5).map((w) => ({
      date: w.started_at.slice(0, 10),
      title: w.title,
      tonnage_kg: w.tonnage_kg,
      sets_done: w.sets.filter((s) => s.done).length,
    }));
    return {
      user_biometrics: {
        name: profile.name,
        sex: profile.sex === 'male' ? 'мужской' : 'женский',
        age,
        height_cm: profile.heightCm,
        weight_kg: profile.weightKg,
        bmi: bmi(profile.weightKg, profile.heightCm),
      },
      user_goal: GOAL_LABELS[profile.goal],
      target_macros: { ...targets, bmr: bmrValue, tdee: tdeeValue },
      consumed_today: { consumed, remaining, water_ml: state.waterToday },
      experience_level: { level: profile.experience, place: profile.place },
      injuries: profile.injuries || 'нет',
      body_stats: {
        latest_measurement: latestMeasurement ?? null,
        one_rm_kg: { bench: latestLift('bench'), squat: latestLift('squat'), deadlift: latestLift('deadlift') },
        recent_workouts: recent,
        today_program: programForDay()?.title ?? 'день отдыха',
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, targets.calories]);

  return {
    ...state,
    age,
    bmr: bmrValue,
    tdee: tdeeValue,
    targets,
    foodToday,
    consumed,
    remaining,
    latestMeasurement,
    latestLift,
    updateProfile,
    addFood,
    removeFood,
    addWater,
    saveWorkout,
    addMeasurement,
    addStrength,
    addPhoto,
    removePhoto,
    coachContext,
  };
}

type AppStore = ReturnType<typeof useAppState>;
const Ctx = createContext<AppStore | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const store = useAppState();
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useApp(): AppStore {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}
