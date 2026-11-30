import { syncEntityDataSchemas } from '@volt/validation';
import type { SyncEntity } from '@volt/types';
import type { ActionContext } from '../data/actions';
import type { SqlExecutor } from '../db/types';
import { LOCAL_ENTITIES, rowToData } from '../sync/entities';

/**
 * Экспорт и импорт данных пользователя.
 *  - JSON: полный формат VOLT FIT (все разделы, повторно импортируется без потерь);
 *  - CSV: таблица одного раздела для просмотра в Excel/Google Таблицах; из CSV
 *    импортируются замеры (наш формат или простой «дата;вес»).
 * Импорт: проверка формата и каждой записи схемой, предпросмотр, защита от дубликатов
 * по содержимому (а не по id: файл может быть с другого аккаунта), новые id для записей.
 */
export const EXPORT_FORMAT = 'volt-fit-export';
export const EXPORT_VERSION = 1;

export const EXPORT_SECTIONS = [
  'workouts',
  'nutrition',
  'measurements',
  'recovery',
  'planner',
] as const;
export type ExportSection = (typeof EXPORT_SECTIONS)[number];

const SECTION_ENTITIES: Record<ExportSection, readonly SyncEntity[]> = {
  workouts: ['workout_sessions', 'workout_session_exercises', 'workout_sets'],
  nutrition: ['user_products', 'food_entries', 'water_entries'],
  measurements: ['body_measurements'],
  recovery: ['recovery_entries', 'supplement_entries'],
  planner: ['planned_events'],
};

/** Порядок импорта: сначала записи, на которые ссылаются другие. */
const IMPORT_ORDER: readonly SyncEntity[] = [
  'user_products',
  'food_entries',
  'water_entries',
  'body_measurements',
  'workout_sessions',
  'workout_session_exercises',
  'workout_sets',
  'recovery_entries',
  'supplement_entries',
  'planned_events',
];

type Rec = Record<string, unknown> & { id: string };

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  app: 'VOLT FIT AI';
  exportedAt: string;
  sections: ExportSection[];
  data: Partial<Record<SyncEntity, Rec[]>>;
}

async function readEntity(db: SqlExecutor, entity: SyncEntity): Promise<Rec[]> {
  const def = LOCAL_ENTITIES[entity];
  const rows = await db.all<Record<string, unknown> & { id: string }>(
    `SELECT * FROM ${def.table} WHERE deleted_at IS NULL`,
  );
  return rows.map((r) => ({ id: r.id, ...rowToData(entity, r) }));
}

export async function buildExport(
  db: SqlExecutor,
  sections: readonly ExportSection[],
  now: Date,
): Promise<ExportFile> {
  const data: Partial<Record<SyncEntity, Rec[]>> = {};
  for (const s of sections) {
    for (const e of SECTION_ENTITIES[s]) {
      const rows = await readEntity(db, e);
      // Незавершённая (активная) тренировка не экспортируется.
      data[e] = e === 'workout_sessions' ? rows.filter((r) => r.status !== 'active') : rows;
    }
  }
  if (data.workout_sessions) {
    const sessions = new Set(data.workout_sessions.map((s) => s.id));
    data.workout_session_exercises = (data.workout_session_exercises ?? []).filter((x) =>
      sessions.has(String(x.sessionId)),
    );
    const exercises = new Set(data.workout_session_exercises.map((x) => x.id));
    data.workout_sets = (data.workout_sets ?? []).filter((x) =>
      exercises.has(String(x.sessionExerciseId)),
    );
  }
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    app: 'VOLT FIT AI',
    exportedAt: now.toISOString(),
    sections: [...sections],
    data,
  };
}

// ───────────────────────── CSV ─────────────────────────

const SEP = ';';

function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const line = (values: unknown[]) => values.map(cell).join(SEP);

/**
 * CSV раздела. Разделитель «;» и десятичная запятая — так файл корректно открывается
 * в Excel с русской локалью. Пустая ячейка — значение неизвестно (не ноль).
 */
export function toCsv(file: ExportFile, section: ExportSection): string {
  const d = file.data;
  const rows: string[] = [];
  if (section === 'measurements') {
    rows.push(line(['date', 'measured_at', 'metric', 'side', 'value', 'unit', 'method', 'note']));
    for (const m of d.body_measurements ?? []) {
      for (const v of (m.values as Record<string, unknown>[]) ?? []) {
        rows.push(
          line([m.localDate, m.measuredAt, v.metric, v.side, v.value, v.unit, v.method, m.note]),
        );
      }
    }
  } else if (section === 'nutrition') {
    rows.push(
      line([
        'date',
        'eaten_at',
        'meal',
        'name',
        'amount',
        'unit',
        'kcal',
        'protein_g',
        'fat_g',
        'carbs_g',
        'fiber_g',
        'sugar_g',
        'salt_g',
        'saturated_fat_g',
        'source',
      ]),
    );
    for (const f of d.food_entries ?? []) {
      rows.push(
        line([
          f.localDate,
          f.eatenAt,
          f.mealTypeId,
          f.name,
          f.amount,
          f.unit,
          f.calories,
          f.proteinG,
          f.fatG,
          f.carbsG,
          f.fiberG,
          f.sugarG,
          f.saltG,
          f.saturatedFatG,
          f.source,
        ]),
      );
    }
    for (const w of d.water_entries ?? []) {
      rows.push(
        line([
          w.localDate,
          w.consumedAt,
          'water',
          'Вода',
          w.amountMl,
          'ml',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          'water',
        ]),
      );
    }
  } else if (section === 'workouts') {
    rows.push(
      line([
        'date',
        'workout',
        'status',
        'exercise_id',
        'set',
        'set_type',
        'load_type',
        'weight_kg',
        'reps',
        'rpe',
        'rir',
        'completed',
      ]),
    );
    const sessions = new Map((d.workout_sessions ?? []).map((s) => [s.id, s]));
    const exercises = new Map((d.workout_session_exercises ?? []).map((x) => [x.id, x]));
    const sets = [...(d.workout_sets ?? [])].sort(
      (a, b) =>
        String(a.sessionExerciseId).localeCompare(String(b.sessionExerciseId)) ||
        Number(a.setIndex) - Number(b.setIndex),
    );
    for (const s of sets) {
      const x = exercises.get(String(s.sessionExerciseId));
      const w = x ? sessions.get(String(x.sessionId)) : undefined;
      if (!x || !w) continue;
      rows.push(
        line([
          w.localDate,
          w.name,
          w.status,
          x.exerciseId ?? x.userExerciseId,
          Number(s.setIndex) + 1,
          s.setType,
          s.loadType,
          s.weightKg,
          s.reps,
          s.rpe,
          s.rir,
          s.completed ? 1 : 0,
        ]),
      );
    }
  } else {
    rows.push(
      line([
        'date',
        'sleep_minutes',
        'sleep_quality',
        'fatigue',
        'stress',
        'soreness',
        'readiness',
        'steps',
        'resting_hr',
        'notes',
      ]),
    );
    for (const r of d.recovery_entries ?? []) {
      rows.push(
        line([
          r.localDate,
          r.sleepMinutes,
          r.sleepQuality,
          r.fatigue,
          r.stress,
          r.soreness,
          r.readiness,
          r.steps,
          r.restingHeartRate,
          r.notes,
        ]),
      );
    }
    if ((d.supplement_entries ?? []).length) {
      rows.push('');
      rows.push(line(['supplement_date', 'taken_at', 'name', 'dosage']));
      for (const s of d.supplement_entries ?? [])
        rows.push(line([s.localDate, s.takenAt, s.name, s.dosage]));
    }
  }
  // BOM — чтобы Excel распознал UTF-8.
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}

/** Разбор CSV (разделитель «;» или «,», кавычки по RFC 4180). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes(';') ? ';' : firstLine.includes('\t') ? '\t' : ',';
  const out: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur === '') quoted = true;
    else if (ch === sep) {
      row.push(cur);
      cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cur);
      if (row.some((c) => c.trim() !== '')) out.push(row);
      row = [];
      cur = '';
    } else cur += ch;
  }
  row.push(cur);
  if (row.some((c) => c.trim() !== '')) out.push(row);
  return out;
}

const num = (s: string | undefined): number | null => {
  if (s === undefined || s.trim() === '') return null;
  const n = Number(s.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/** Дата в форматах YYYY-MM-DD или DD.MM.YYYY. */
function parseDate(s: string | undefined): string | null {
  const t = (s ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : null;
}

/** CSV замеров → записи body_measurements (группировка по времени замера). */
export function measurementsFromCsv(text: string): { records: Rec[]; errors: string[] } {
  const rows = parseCsv(text);
  const errors: string[] = [];
  if (rows.length < 2) return { records: [], errors: ['В файле нет строк с данными'] };
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const groups = new Map<string, Rec>();
  const isOurs = col('metric') >= 0 && col('value') >= 0;
  const weightCol = header.findIndex((h) => h === 'weight' || h === 'weight_kg' || h === 'вес');
  const dateCol = header.findIndex((h) => h === 'date' || h === 'дата');
  if (!isOurs && (weightCol < 0 || dateCol < 0)) {
    return { records: [], errors: ['Не найдены колонки: нужен формат VOLT FIT или «date;weight»'] };
  }
  rows.slice(1).forEach((r, i) => {
    const date = parseDate(r[isOurs ? col('date') : dateCol]);
    if (!date) return errors.push(`Строка ${i + 2}: неверная дата`);
    const measuredAt =
      isOurs && r[col('measured_at')]?.trim()
        ? r[col('measured_at')]!.trim()
        : `${date}T08:00:00.000Z`;
    const value = num(r[isOurs ? col('value') : weightCol]);
    if (value === null) return errors.push(`Строка ${i + 2}: нет значения`);
    const v = isOurs
      ? {
          metric: r[col('metric')]?.trim(),
          side: r[col('side')]?.trim() || 'none',
          value,
          unit: r[col('unit')]?.trim(),
          method: r[col('method')]?.trim() || null,
        }
      : { metric: 'weight', side: 'none', value, unit: 'kg', method: null };
    const key = measuredAt;
    const g = groups.get(key) ?? {
      id: `csv-${groups.size}`,
      localDate: date,
      measuredAt,
      note: isOurs ? r[col('note')]?.trim() || null : null,
      source: 'import',
      values: [] as unknown[],
    };
    (g.values as unknown[]).push(v);
    groups.set(key, g);
  });
  return { records: [...groups.values()], errors };
}

// ───────────────────────── Импорт ─────────────────────────

export interface ImportPreview {
  /** Количество новых записей по сущностям. */
  added: Partial<Record<SyncEntity, number>>;
  duplicates: number;
  invalid: number;
  errors: string[];
  /** Готовые к записи данные (с новыми id) — применяются applyImport. */
  plan: { entity: SyncEntity; id: string; data: Record<string, unknown> }[];
}

export class ImportFormatError extends Error {}

/** Проверка JSON-файла экспорта и приведение к ExportFile. */
export function parseExportJson(text: string): ExportFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new ImportFormatError('Файл не является JSON');
  }
  const f = raw as Partial<ExportFile>;
  if (!f || f.format !== EXPORT_FORMAT)
    throw new ImportFormatError('Это не файл экспорта VOLT FIT');
  if (typeof f.version !== 'number' || f.version > EXPORT_VERSION) {
    throw new ImportFormatError('Файл создан более новой версией приложения');
  }
  if (!f.data || typeof f.data !== 'object') throw new ImportFormatError('В файле нет данных');
  return f as ExportFile;
}

const round3 = (v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);

/** Отпечаток содержимого записи для защиты от дубликатов. */
function fingerprint(entity: SyncEntity, d: Record<string, unknown>): string | null {
  switch (entity) {
    case 'body_measurements': {
      const values = ((d.values as Record<string, unknown>[]) ?? [])
        .map(
          (v) =>
            `${String(v.metric)}:${String(v.side ?? 'none')}:${String(round3(v.value))}:${String(v.unit)}`,
        )
        .sort()
        .join('|');
      return `${String(d.measuredAt)}#${values}`;
    }
    case 'food_entries':
      return `${String(d.eatenAt)}#${String(d.name)}#${String(round3(d.amount))}#${String(d.unit)}`;
    case 'water_entries':
      return `${String(d.consumedAt)}#${String(d.amountMl)}`;
    case 'workout_sessions':
      return `${String(d.startedAt)}#${String(d.name)}`;
    case 'recovery_entries':
      return String(d.localDate);
    case 'supplement_entries':
      return `${String(d.takenAt)}#${String(d.name)}`;
    case 'planned_events':
      return `${String(d.localDate)}#${String(d.localTime ?? '')}#${String(d.kind)}#${String(d.title)}`;
    case 'user_products':
      return `${String(d.name).toLowerCase()}#${String(d.brand ?? '').toLowerCase()}#${String(d.gtin14 ?? '')}`;
    default:
      // Упражнения и подходы импортируются только вместе с новой тренировкой.
      return null;
  }
}

export async function previewImport(
  db: SqlExecutor,
  data: Partial<Record<SyncEntity, Rec[]>>,
  newId: () => string,
): Promise<ImportPreview> {
  const preview: ImportPreview = { added: {}, duplicates: 0, invalid: 0, errors: [], plan: [] };
  const idMap = new Map<string, string>();
  for (const entity of IMPORT_ORDER) {
    const incoming = data[entity];
    if (!Array.isArray(incoming) || incoming.length === 0) continue;
    const existing = new Set(
      (await readEntity(db, entity))
        .map((r) => fingerprint(entity, r))
        .filter((f): f is string => f !== null),
    );
    const schema = syncEntityDataSchemas[entity];
    for (const rec of incoming) {
      if (!rec || typeof rec !== 'object') {
        preview.invalid += 1;
        continue;
      }
      const { id: oldId, ...rest } = rec;
      const remapped: Record<string, unknown> = { ...rest };
      if (entity === 'workout_session_exercises') {
        const s = idMap.get(String(rest.sessionId));
        if (!s) continue; // тренировка не импортируется (дубликат) — пропускаем её упражнения
        if (!rest.exerciseId) {
          preview.invalid += 1;
          preview.errors.push(
            'Пропущено пользовательское упражнение: перенос пока не поддерживается',
          );
          continue;
        }
        remapped.sessionId = s;
        remapped.userExerciseId = null;
      }
      if (entity === 'workout_sets') {
        const x = idMap.get(String(rest.sessionExerciseId));
        if (!x) continue;
        remapped.sessionExerciseId = x;
      }
      if (entity === 'food_entries' && rest.userProductId) {
        remapped.userProductId = idMap.get(String(rest.userProductId)) ?? null;
      }
      if (entity === 'workout_sessions' && rest.status === 'active') {
        preview.invalid += 1;
        continue;
      }
      if (entity === 'body_measurements') remapped.source = 'import';
      const parsed = schema.safeParse(remapped);
      if (!parsed.success) {
        preview.invalid += 1;
        if (preview.errors.length < 20) {
          preview.errors.push(`${entity}: ${parsed.error.issues[0]?.message ?? 'неверные данные'}`);
        }
        continue;
      }
      const fp = fingerprint(entity, parsed.data as Record<string, unknown>);
      if (fp !== null && existing.has(fp)) {
        preview.duplicates += 1;
        // Ссылки на уже существующий свой продукт сохраняются через его локальный id.
        if (entity === 'user_products') {
          const local = (await readEntity(db, entity)).find((r) => fingerprint(entity, r) === fp);
          if (local) idMap.set(String(oldId), local.id);
        }
        continue;
      }
      if (fp !== null) existing.add(fp);
      const id = newId();
      idMap.set(String(oldId), id);
      preview.plan.push({ entity, id, data: parsed.data as Record<string, unknown> });
      preview.added[entity] = (preview.added[entity] ?? 0) + 1;
    }
  }
  return preview;
}

/** Запись подготовленного импорта одной транзакцией (с постановкой в очередь синхронизации). */
export async function applyImport(ctx: ActionContext, preview: ImportPreview): Promise<number> {
  await ctx.store.write(async (w) => {
    for (const p of preview.plan) await w.save(p.entity, p.id, p.data);
  });
  return preview.plan.length;
}
