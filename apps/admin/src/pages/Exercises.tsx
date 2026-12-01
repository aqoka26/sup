import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Badge,
  Button,
  Card,
  ErrorText,
  Input,
  Loading,
  Select,
  Table,
  TextArea,
} from '../components/ui';
import { ApiError, api, dt, get } from '../lib/api';
import type {
  Equipment,
  ExerciseDetail,
  ExerciseInput,
  ExerciseListItem,
  ExerciseStatus,
  Muscle,
} from '../lib/types';

const STATUS: Record<ExerciseStatus, string> = {
  draft: 'черновик',
  published: 'опубликовано',
  archived: 'в архиве',
};
const TONE = { draft: 'warn', published: 'ok', archived: 'muted' } as const;
const opts = (o: Record<string, string>) =>
  Object.entries(o).map(([value, label]) => ({ value, label }));

const TYPES = {
  strength: 'Силовое',
  cardio: 'Кардио',
  mobility: 'Мобильность',
  stretching: 'Растяжка',
  plyometric: 'Плиометрика',
  functional: 'Функциональное',
};
const LOADS = {
  external: 'Внешний вес',
  bodyweight: 'Свой вес',
  bodyweight_plus: 'Свой вес + отягощение',
  assisted: 'С помощью',
  machine: 'Тренажёр',
};
const LEVELS = { beginner: 'Новичок', intermediate: 'Средний', advanced: 'Продвинутый' };
const PATTERNS = {
  '': '—',
  push: 'Жим',
  pull: 'Тяга',
  squat: 'Присед',
  hinge: 'Наклон',
  lunge: 'Выпад',
  carry: 'Перенос',
  rotation: 'Вращение',
  isolation: 'Изоляция',
  locomotion: 'Передвижение',
  other: 'Другое',
};
const POSITIONS = {
  '': '—',
  standing: 'Стоя',
  seated: 'Сидя',
  lying: 'Лёжа',
  kneeling: 'На коленях',
  hanging: 'В висе',
  other: 'Другое',
};
const TRACKING = { reps: 'Повторения', time: 'Время', cardio: 'Кардио (дистанция/время)' };
const LOCATIONS = { home: 'Дом', gym: 'Зал', outdoor: 'Улица' };

export function ExercisesPage() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const params = new URLSearchParams();
  if (search) params.set('q', search);
  if (status) params.set('status', status);
  const list = useQuery({
    queryKey: ['exercises', search, status],
    queryFn: () =>
      get<{ items: ExerciseListItem[] }>(`/admin/content/exercises?${params.toString()}`),
  });
  return (
    <>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Упражнения</h1>
        <Link to="/exercises/new">
          <Button>Новое упражнение</Button>
        </Link>
      </div>
      <form
        className="grid gap-3 md:grid-cols-3 md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(q.trim());
        }}
      >
        <Input label="Название" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select
          label="Статус"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          options={[{ value: '', label: 'Все' }, ...opts(STATUS)]}
        />
        <Button type="submit">Найти</Button>
      </form>
      <Card>
        {list.isLoading ? <Loading /> : null}
        <ErrorText error={list.error} />
        {list.data && list.data.items.length === 0 ? (
          <p className="text-sm text-muted">Ничего не нашли.</p>
        ) : null}
        {list.data && list.data.items.length > 0 ? (
          <Table head={['Название', 'Мышцы', 'Уровень', 'Статус', 'Перевод', 'Медиа', 'Изменено']}>
            {list.data.items.map((x) => (
              <tr key={x.id}>
                <td className="px-2 py-2">
                  <Link to={`/exercises/${x.id}`} className="text-primary hover:underline">
                    {x.name_ru}
                  </Link>
                  <div className="text-xs text-muted">{x.name_en}</div>
                </td>
                <td className="px-2 py-2 text-muted">{x.primary_muscle_id}</td>
                <td className="px-2 py-2 text-muted">
                  {LEVELS[x.difficulty as keyof typeof LEVELS] ?? x.difficulty}
                </td>
                <td className="px-2 py-2">
                  <Badge tone={TONE[x.status]}>{STATUS[x.status]}</Badge>
                </td>
                <td className="px-2 py-2">
                  {x.translated ? '✓' : <span className="text-warning">нет EN</span>}
                </td>
                <td className="px-2 py-2 tabular-nums text-muted">{x.media}</td>
                <td className="whitespace-nowrap px-2 py-2 text-muted">{dt(x.updated_at)}</td>
              </tr>
            ))}
          </Table>
        ) : null}
      </Card>
    </>
  );
}

const EMPTY: ExerciseInput = {
  nameRu: '',
  nameEn: '',
  descriptionRu: null,
  descriptionEn: null,
  primaryMuscleId: '',
  secondaryMuscleIds: [],
  equipmentIds: [],
  exerciseType: 'strength',
  loadType: 'external',
  bodyweightFactor: null,
  difficulty: 'beginner',
  movementPattern: null,
  bodyPosition: null,
  unilateral: false,
  locations: ['gym'],
  steps: [],
  tracking: 'reps',
  breathingRu: null,
  commonMistakes: [],
  precautions: [],
};

const lines = (s: string) =>
  s
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
const orNull = (s: string) => (s.trim() ? s.trim() : null);

function Checks({
  items,
  value,
  onChange,
}: {
  items: { id: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {items.map((i) => (
        <label key={i.id} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={value.includes(i.id)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, i.id] : value.filter((x) => x !== i.id))
            }
          />
          {i.label}
        </label>
      ))}
    </div>
  );
}

export function ExerciseEditPage() {
  const { id = '' } = useParams();
  const isNew = id === 'new';
  const ref = useQuery({
    queryKey: ['reference'],
    queryFn: () => get<{ muscles: Muscle[]; equipment: Equipment[] }>('/admin/content/reference'),
    staleTime: Infinity,
  });
  const ex = useQuery({
    queryKey: ['exercise', id],
    queryFn: () => get<ExerciseDetail>(`/admin/content/exercises/${id}`),
    enabled: !isNew,
  });
  if (ref.isLoading || ex.isLoading) return <Loading />;
  if (ref.error ?? ex.error) return <ErrorText error={ref.error ?? ex.error} />;
  return (
    <ExerciseForm
      key={ex.data ? `${ex.data.id}:${ex.data.version}` : 'new'}
      detail={ex.data ?? null}
      muscles={ref.data!.muscles}
      equipment={ref.data!.equipment}
    />
  );
}

function ExerciseForm({
  detail,
  muscles,
  equipment,
}: {
  detail: ExerciseDetail | null;
  muscles: Muscle[];
  equipment: Equipment[];
}) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [f, setF] = useState<ExerciseInput>(() => {
    if (!detail) return { ...EMPTY, primaryMuscleId: muscles[0]?.id ?? '' };
    const {
      id: _id,
      slug: _s,
      status: _st,
      version: _v,
      updatedAt: _u,
      media: _m,
      ...rest
    } = detail;
    return rest;
  });
  const [text, setText] = useState({
    steps: f.steps.join('\n'),
    mistakes: f.commonMistakes.join('\n'),
    precautions: f.precautions.join('\n'),
  });
  const set = <K extends keyof ExerciseInput>(k: K, v: ExerciseInput[K]) =>
    setF((p) => ({ ...p, [k]: v }));

  const body = (): ExerciseInput => ({
    ...f,
    steps: lines(text.steps),
    commonMistakes: lines(text.mistakes),
    precautions: lines(text.precautions),
  });
  const save = useMutation({
    mutationFn: async () =>
      detail
        ? api<{ id: string }>('PUT', `/admin/content/exercises/${detail.id}`, {
            ...body(),
            version: detail.version,
          })
        : api<{ id: string }>('POST', '/admin/content/exercises', body()),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['exercises'] });
      void qc.invalidateQueries({ queryKey: ['exercise', r.id] });
      if (!detail) void nav(`/exercises/${r.id}`, { replace: true });
    },
  });
  const setStatus = useMutation({
    mutationFn: (s: ExerciseStatus) =>
      api('POST', `/admin/content/exercises/${detail!.id}/status`, { status: s }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['exercises'] });
      void qc.invalidateQueries({ queryKey: ['exercise', detail!.id] });
    },
  });
  const conflict = save.error instanceof ApiError && save.error.code === 'VERSION_CONFLICT';
  const muscleOpts = muscles.map((m) => ({ value: m.id, label: m.name_ru }));

  return (
    <>
      <Link to="/exercises" className="text-sm text-muted hover:text-white">
        ← Упражнения
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{detail ? detail.nameRu : 'Новое упражнение'}</h1>
        {detail ? <Badge tone={TONE[detail.status]}>{STATUS[detail.status]}</Badge> : null}
        {detail ? (
          <span className="text-xs text-muted">
            версия {detail.version} · {dt(detail.updatedAt)}
          </span>
        ) : null}
      </div>
      {!detail ? (
        <p className="text-sm text-muted">
          Новое упражнение сохраняется черновиком и появится в приложении после публикации.
        </p>
      ) : null}
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Card title="Название и описание">
          <div className="grid gap-3 md:grid-cols-2">
            <Input
              label="Название (RU)"
              required
              maxLength={120}
              value={f.nameRu}
              onChange={(e) => set('nameRu', e.target.value)}
            />
            <Input
              label="Название (EN)"
              required
              maxLength={120}
              value={f.nameEn}
              onChange={(e) => set('nameEn', e.target.value)}
            />
            <TextArea
              label="Описание (RU)"
              rows={3}
              maxLength={2000}
              value={f.descriptionRu ?? ''}
              onChange={(e) => set('descriptionRu', orNull(e.target.value))}
            />
            <TextArea
              label="Описание (EN)"
              rows={3}
              maxLength={2000}
              value={f.descriptionEn ?? ''}
              onChange={(e) => set('descriptionEn', orNull(e.target.value))}
            />
          </div>
        </Card>
        <Card title="Классификация">
          <div className="grid gap-3 md:grid-cols-3">
            <Select
              label="Тип"
              value={f.exerciseType}
              onChange={(e) => set('exerciseType', e.target.value)}
              options={opts(TYPES)}
            />
            <Select
              label="Нагрузка"
              value={f.loadType}
              onChange={(e) => set('loadType', e.target.value)}
              options={opts(LOADS)}
            />
            <Select
              label="Уровень"
              value={f.difficulty}
              onChange={(e) => set('difficulty', e.target.value)}
              options={opts(LEVELS)}
            />
            <Select
              label="Паттерн движения"
              value={f.movementPattern ?? ''}
              onChange={(e) => set('movementPattern', e.target.value || null)}
              options={opts(PATTERNS)}
            />
            <Select
              label="Положение тела"
              value={f.bodyPosition ?? ''}
              onChange={(e) => set('bodyPosition', e.target.value || null)}
              options={opts(POSITIONS)}
            />
            <Select
              label="Учёт"
              value={f.tracking}
              onChange={(e) => set('tracking', e.target.value)}
              options={opts(TRACKING)}
            />
            <Input
              label="Доля веса тела (0–1.5)"
              inputMode="decimal"
              value={f.bodyweightFactor === null ? '' : String(f.bodyweightFactor)}
              onChange={(e) => {
                const s = e.target.value.replace(',', '.').trim();
                set('bodyweightFactor', s === '' || Number.isNaN(Number(s)) ? null : Number(s));
              }}
            />
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input
                type="checkbox"
                checked={f.unilateral}
                onChange={(e) => set('unilateral', e.target.checked)}
              />
              Выполняется на одну сторону
            </label>
          </div>
          <div className="mt-3 space-y-1">
            <span className="text-xs font-medium uppercase text-muted">Где можно выполнять</span>
            <Checks
              items={opts(LOCATIONS).map((o) => ({ id: o.value, label: o.label }))}
              value={f.locations}
              onChange={(v) => set('locations', v)}
            />
          </div>
        </Card>
        <Card title="Мышцы и оборудование">
          <div className="space-y-3">
            <Select
              label="Основная мышца"
              value={f.primaryMuscleId}
              onChange={(e) => set('primaryMuscleId', e.target.value)}
              options={muscleOpts}
            />
            <div className="space-y-1">
              <span className="text-xs font-medium uppercase text-muted">
                Вспомогательные мышцы
              </span>
              <Checks
                items={muscles
                  .filter((m) => m.id !== f.primaryMuscleId)
                  .map((m) => ({ id: m.id, label: m.name_ru }))}
                value={f.secondaryMuscleIds}
                onChange={(v) => set('secondaryMuscleIds', v)}
              />
            </div>
            <div className="space-y-1">
              <span className="text-xs font-medium uppercase text-muted">Оборудование</span>
              <Checks
                items={equipment.map((q) => ({ id: q.id, label: q.name_ru }))}
                value={f.equipmentIds}
                onChange={(v) => set('equipmentIds', v)}
              />
            </div>
          </div>
        </Card>
        <Card title="Техника и безопасность">
          <div className="space-y-3">
            <TextArea
              label="Шаги техники — по одному в строке"
              rows={6}
              value={text.steps}
              onChange={(e) => setText({ ...text, steps: e.target.value })}
            />
            <TextArea
              label="Дыхание"
              rows={2}
              maxLength={500}
              value={f.breathingRu ?? ''}
              onChange={(e) => set('breathingRu', orNull(e.target.value))}
            />
            <TextArea
              label="Частые ошибки — по одной в строке"
              rows={4}
              value={text.mistakes}
              onChange={(e) => setText({ ...text, mistakes: e.target.value })}
            />
            <TextArea
              label="Меры предосторожности — по одной в строке"
              rows={3}
              value={text.precautions}
              onChange={(e) => setText({ ...text, precautions: e.target.value })}
            />
          </div>
        </Card>
        {conflict ? (
          <p role="alert" className="text-sm text-error">
            Кто-то сохранил упражнение раньше тебя. Обнови страницу, чтобы увидеть свежую версию, и
            внеси правки снова.
          </p>
        ) : (
          <ErrorText error={save.error} />
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" busy={save.isPending}>
            {detail ? 'Сохранить' : 'Создать черновик'}
          </Button>
          {detail && detail.status !== 'published' ? (
            <Button
              type="button"
              kind="secondary"
              busy={setStatus.isPending}
              onClick={() => setStatus.mutate('published')}
            >
              Опубликовать
            </Button>
          ) : null}
          {detail && detail.status === 'published' ? (
            <Button
              type="button"
              kind="secondary"
              busy={setStatus.isPending}
              onClick={() => setStatus.mutate('draft')}
            >
              Снять с публикации
            </Button>
          ) : null}
          {detail && detail.status !== 'archived' ? (
            <Button
              type="button"
              kind="danger"
              busy={setStatus.isPending}
              onClick={() => setStatus.mutate('archived')}
            >
              В архив
            </Button>
          ) : null}
        </div>
        <ErrorText error={setStatus.error} />
      </form>
      {detail ? <MediaCard detail={detail} /> : null}
    </>
  );
}

function MediaCard({ detail }: { detail: ExerciseDetail }) {
  const qc = useQueryClient();
  const [m, setM] = useState({ mediaFileId: '', kind: 'image', license: '', attribution: '' });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['exercise', detail.id] });
  const add = useMutation({
    mutationFn: () =>
      api('POST', `/admin/content/exercises/${detail.id}/media`, {
        mediaFileId: m.mediaFileId.trim(),
        kind: m.kind,
        license: m.license.trim(),
        attribution: orNull(m.attribution),
      }),
    onSuccess: () => {
      setM({ mediaFileId: '', kind: 'image', license: '', attribution: '' });
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (mid: string) =>
      api('DELETE', `/admin/content/exercises/${detail.id}/media/${mid}`),
    onSuccess: refresh,
  });
  return (
    <Card title="Медиа">
      <p className="mb-3 text-xs text-muted">
        Только своя съёмка или материалы с открытой лицензией. Лицензия и авторство обязательны к
        указанию.
      </p>
      {detail.media.length === 0 ? <p className="text-sm text-muted">Медиа нет.</p> : null}
      {detail.media.length > 0 ? (
        <Table head={['Файл', 'Тип', 'Лицензия', 'Автор', '']}>
          {detail.media.map((x) => (
            <tr key={x.id}>
              <td className="px-2 py-2 font-mono text-xs">{x.media_file_id}</td>
              <td className="px-2 py-2">{x.kind}</td>
              <td className="px-2 py-2">{x.license}</td>
              <td className="px-2 py-2 text-muted">{x.attribution ?? '—'}</td>
              <td className="px-2 py-2 text-right">
                <Button kind="danger" busy={remove.isPending} onClick={() => remove.mutate(x.id)}>
                  Убрать
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      ) : null}
      <form
        className="mt-4 grid gap-3 md:grid-cols-4 md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Input
          label="ID загруженного файла"
          required
          value={m.mediaFileId}
          onChange={(e) => setM({ ...m, mediaFileId: e.target.value })}
        />
        <Select
          label="Тип"
          value={m.kind}
          onChange={(e) => setM({ ...m, kind: e.target.value })}
          options={[
            { value: 'image', label: 'Изображение' },
            { value: 'video', label: 'Видео' },
            { value: 'animation', label: 'Анимация' },
          ]}
        />
        <Input
          label="Лицензия"
          required
          placeholder="CC BY 4.0 / своя съёмка"
          value={m.license}
          onChange={(e) => setM({ ...m, license: e.target.value })}
        />
        <Input
          label="Автор"
          value={m.attribution}
          onChange={(e) => setM({ ...m, attribution: e.target.value })}
        />
        <div className="md:col-span-4">
          <ErrorText error={add.error ?? remove.error} />
          <Button type="submit" kind="secondary" busy={add.isPending}>
            Привязать
          </Button>
        </div>
      </form>
    </Card>
  );
}
