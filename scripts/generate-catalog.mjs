// Генерирует migrations/d1/0008_exercise_catalog.sql из migrations/seed/*.mjs.
// `node scripts/generate-catalog.mjs --check` — проверяет, что файл актуален (используется в migrations:check).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXERCISES } from '../migrations/seed/exercises.mjs';
import { PROGRAMS } from '../migrations/seed/programs.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'migrations/d1/0008_exercise_catalog.sql');
const TS = '2026-11-27T00:00:00.000Z';

const q = (v) =>
  v === null || v === undefined
    ? 'NULL'
    : typeof v === 'number'
      ? String(v)
      : `'${String(v).replaceAll("'", "''")}'`;
const json = (v) => q(JSON.stringify(v));

const HOME_EQUIPMENT = new Set([
  'none',
  'dumbbell',
  'kettlebell',
  'resistance_band',
  'pull_up_bar',
  'jump_rope',
  'bench',
]);
const OUTDOOR_EQUIPMENT = new Set(['none', 'pull_up_bar', 'jump_rope', 'resistance_band']);

const PRECAUTIONS = {
  hinge: ['Держи спину нейтральной; при боли в пояснице остановись и снизь вес'],
  squat: ['При боли в коленях уменьши глубину и вес, проверь положение стоп'],
  lunge: ['При боли в коленях укороти амплитуду или выбери обратные выпады'],
  push: ['При боли в плече сократи амплитуду и не опускай вес ниже комфортной точки'],
  pull: ['Не дёргай вес рывком; при боли в локтях снизь нагрузку'],
  locomotion: [
    'Начинай с разминки и умеренного темпа; при боли в груди или головокружении остановись',
  ],
  default: ['Работай без боли; при неприятных ощущениях прекрати упражнение'],
};

const BREATHING = {
  strength: 'Выдох на усилии, вдох на возвращении',
  plyometric: 'Выдох на прыжке, вдох при приземлении',
  functional: 'Ровное дыхание, без задержки',
  cardio: 'Ровное ритмичное дыхание',
  mobility: 'Медленное дыхание, движение на выдохе',
  stretching: 'Глубокое спокойное дыхание, расслабление на выдохе',
};

function locations(eq) {
  const loc = ['gym'];
  if (eq.every((e) => HOME_EQUIPMENT.has(e))) loc.push('home');
  if (eq.every((e) => OUTDOOR_EQUIPMENT.has(e))) loc.push('outdoor');
  return loc;
}

export function buildSql() {
  const lines = [
    '-- Сгенерировано scripts/generate-catalog.mjs из migrations/seed. Не редактировать вручную.',
    '-- Каталог упражнений и встроенные программы тренировок.',
    '',
    "ALTER TABLE workout_programs ADD COLUMN level TEXT CHECK (level IS NULL OR level IN ('beginner', 'intermediate', 'advanced'));",
    "ALTER TABLE workout_programs ADD COLUMN locations_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(locations_json));",
    'ALTER TABLE workout_programs ADD COLUMN days_per_week INTEGER CHECK (days_per_week IS NULL OR days_per_week BETWEEN 1 AND 7);',
    '',
  ];
  const slugs = new Set(EXERCISES.map((e) => e[0]));
  for (const e of EXERCISES) {
    const [
      slug,
      ru,
      en,
      muscle,
      secondary,
      type,
      load,
      diff,
      pattern,
      pos,
      eq,
      desc,
      steps,
      mistakes,
      extra = {},
    ] = e;
    const technique = { steps, tracking: extra.track ?? (type === 'cardio' ? 'cardio' : 'reps') };
    lines.push(
      `INSERT INTO exercises (id, slug, name_ru, name_en, description_ru, primary_muscle_id, exercise_type, load_type, bodyweight_factor, difficulty, movement_pattern, body_position, unilateral, locations_json, technique_json, breathing_ru, common_mistakes_json, precautions_json, status, version, created_at, updated_at) VALUES (` +
        [
          q(slug),
          q(slug),
          q(ru),
          q(en),
          q(desc),
          q(muscle),
          q(type),
          q(load),
          q(extra.bw ?? null),
          q(diff),
          q(pattern),
          q(pos),
          extra.uni ? 1 : 0,
          json(locations(eq)),
          json(technique),
          q(BREATHING[type]),
          json(mistakes),
          json(PRECAUTIONS[pattern] ?? PRECAUTIONS.default),
          q('published'),
          1,
          q(TS),
          q(TS),
        ].join(', ') +
        ');',
    );
    lines.push(
      `INSERT INTO exercise_muscles (exercise_id, muscle_group_id, role, load_factor) VALUES (${q(slug)}, ${q(muscle)}, 'primary', 1);`,
    );
    for (const m of secondary)
      lines.push(
        `INSERT INTO exercise_muscles (exercise_id, muscle_group_id, role, load_factor) VALUES (${q(slug)}, ${q(m)}, 'secondary', 0.5);`,
      );
    for (const item of eq)
      lines.push(
        `INSERT INTO exercise_equipment (exercise_id, equipment_id) VALUES (${q(slug)}, ${q(item)});`,
      );
  }
  for (const e of EXERCISES) {
    for (const alt of e[14]?.alts ?? []) {
      if (!slugs.has(alt)) throw new Error(`Unknown alternative ${alt} for ${e[0]}`);
      lines.push(
        `INSERT INTO exercise_alternatives (exercise_id, alternative_id) VALUES (${q(e[0])}, ${q(alt)});`,
      );
    }
  }
  lines.push('');
  for (const p of PROGRAMS) {
    const pid = `prog_${p.key}`;
    lines.push(
      `INSERT INTO workout_programs (id, user_id, name, description, split_type, goal_type, duration_weeks, source, is_active, version, created_at, updated_at, level, locations_json, days_per_week) VALUES (` +
        [
          q(pid),
          'NULL',
          q(p.name),
          q(p.description),
          q(p.split),
          q(p.goal),
          p.weeks,
          q('catalog'),
          0,
          1,
          q(TS),
          q(TS),
          q(p.level),
          json(p.locations),
          p.days.length,
        ].join(', ') +
        ');',
    );
    p.days.forEach((d, di) => {
      const did = `${pid}_d${di}`;
      lines.push(
        `INSERT INTO program_days (id, program_id, day_index, weekday, name) VALUES (${q(did)}, ${q(pid)}, ${di}, NULL, ${q(d.name)});`,
      );
      d.ex.forEach(([slug, sets, repMin, repMax, rest], ei) => {
        if (!slugs.has(slug)) throw new Error(`Unknown exercise ${slug} in ${pid}`);
        lines.push(
          `INSERT INTO program_exercises (id, program_day_id, exercise_id, sort_order, working_sets, rep_min, rep_max, rest_sec) VALUES (${q(`${did}_e${ei}`)}, ${q(did)}, ${q(slug)}, ${ei}, ${sets}, ${repMin}, ${repMax}, ${rest});`,
        );
      });
    });
  }
  return lines.join('\n') + '\n';
}

const sql = buildSql();
if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(OUT, 'utf8');
  } catch {
    // нет файла
  }
  if (current !== sql) {
    console.error(
      '✗ migrations/d1/0008_exercise_catalog.sql устарел: запусти node scripts/generate-catalog.mjs',
    );
    process.exit(1);
  }
  console.log(`catalog: ${EXERCISES.length} exercises, ${PROGRAMS.length} programs — up to date`);
} else {
  writeFileSync(OUT, sql);
  console.log(`catalog: ${EXERCISES.length} exercises, ${PROGRAMS.length} programs -> ${OUT}`);
}
