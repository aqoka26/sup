import type {
  CatalogProgram,
  ExperienceLevel,
  GoalType,
  LoadType,
  TrainingLocation,
} from '@volt/types';

export interface ProgramPreferences {
  location: TrainingLocation | null;
  daysPerWeek: number | null;
  experience: ExperienceLevel | null;
  goal: GoalType | null;
}

export type ProgramMatchReason =
  | 'location_match'
  | 'location_mismatch'
  | 'days_match'
  | 'days_close'
  | 'days_too_many'
  | 'level_match'
  | 'level_too_hard'
  | 'level_easier'
  | 'goal_match';

export interface ProgramMatch {
  program: CatalogProgram;
  score: number;
  reasons: ProgramMatchReason[];
}

const LEVEL_RANK: Record<ExperienceLevel, number> = { beginner: 0, intermediate: 1, advanced: 2 };

/** Цели, для которых подходят программы на набор массы и общую форму. */
const GOAL_AFFINITY: Partial<Record<GoalType, GoalType[]>> = {
  recomposition: ['muscle_gain', 'fat_loss', 'general_health'],
  maintenance: ['general_health', 'muscle_gain'],
  general_health: ['general_health', 'endurance'],
  fat_loss: ['fat_loss', 'general_health'],
};

/**
 * Детерминированный подбор встроенных программ по анкете. Программы сложнее уровня
 * пользователя и требующие больше дней, чем он готов тренироваться, уходят вниз списка.
 */
export function recommendPrograms(
  programs: readonly CatalogProgram[],
  prefs: ProgramPreferences,
): ProgramMatch[] {
  const userLevel = prefs.experience ? LEVEL_RANK[prefs.experience] : 0;
  return programs
    .map((program): ProgramMatch => {
      let score = 0;
      const reasons: ProgramMatchReason[] = [];
      if (prefs.location) {
        const ok =
          prefs.location === 'mixed'
            ? program.locations.length > 0
            : program.locations.includes(prefs.location);
        if (ok) {
          score += 40;
          reasons.push('location_match');
        } else {
          score -= 60;
          reasons.push('location_mismatch');
        }
      }
      if (prefs.daysPerWeek) {
        const diff = program.daysPerWeek - prefs.daysPerWeek;
        if (diff === 0) {
          score += 30;
          reasons.push('days_match');
        } else if (diff > 0) {
          score -= 25 * diff;
          reasons.push('days_too_many');
        } else {
          score += Math.max(0, 20 + 8 * diff);
          reasons.push('days_close');
        }
      }
      if (program.level) {
        const lvl = LEVEL_RANK[program.level];
        if (lvl === userLevel) {
          score += 20;
          reasons.push('level_match');
        } else if (lvl > userLevel) {
          score -= 40 * (lvl - userLevel);
          reasons.push('level_too_hard');
        } else {
          score += 5;
          reasons.push('level_easier');
        }
      }
      if (prefs.goal && program.goalType) {
        const accepted = GOAL_AFFINITY[prefs.goal] ?? [prefs.goal];
        if (program.goalType === prefs.goal || accepted.includes(program.goalType)) {
          score += program.goalType === prefs.goal ? 25 : 12;
          reasons.push('goal_match');
        }
      }
      return { program, score, reasons };
    })
    .sort((a, b) => b.score - a.score || a.program.name.localeCompare(b.program.name));
}

/** Минимальный шаг веса по оборудованию для прогрессии, кг. */
export function weightStepFor(equipmentIds: readonly string[], loadType: LoadType): number {
  if (loadType === 'bodyweight' || loadType === 'assisted') return 2.5;
  if (equipmentIds.includes('barbell') || equipmentIds.includes('smith_machine')) return 2.5;
  if (equipmentIds.includes('dumbbell')) return 2;
  if (equipmentIds.includes('kettlebell')) return 4;
  if (equipmentIds.includes('ez_bar')) return 2.5;
  return 5; // тренажёры и блоки — шаг плитки стека
}

/** Следующий день программы по кругу. */
export function nextProgramDayIndex(lastDayIndex: number | null, dayCount: number): number {
  if (dayCount <= 0) return 0;
  if (lastDayIndex === null || lastDayIndex < 0) return 0;
  return (lastDayIndex + 1) % dayCount;
}
