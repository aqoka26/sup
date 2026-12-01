import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ErrorText, Input, Loading, Select, Table } from '../components/ui';
import { api, get } from '../lib/api';
import type { ExerciseStatus, ProductRow, RecipeRow } from '../lib/types';

const MOD = { pending: 'на проверке', approved: 'одобрен', rejected: 'отклонён' } as const;
const MOD_TONE = { pending: 'warn', approved: 'ok', rejected: 'bad' } as const;
const SOURCE: Record<string, string> = {
  catalog: 'каталог',
  open_food_facts: 'Open Food Facts',
  admin: 'панель',
};
const RSTATUS: Record<ExerciseStatus, string> = {
  draft: 'черновик',
  published: 'опубликован',
  archived: 'в архиве',
};
const num = (v: number | null) => (v === null ? '—' : String(Math.round(v * 10) / 10));

type Nutr = { calories: string; protein_g: string; fat_g: string; carbs_g: string };
const toNum = (s: string) => {
  const t = s.trim().replace(',', '.');
  return t === '' ? null : Number(t);
};

function ProductEditor({ p, onDone }: { p: ProductRow; onDone: () => void }) {
  const qc = useQueryClient();
  const [n, setN] = useState<Nutr>({
    calories: p.calories === null ? '' : String(p.calories),
    protein_g: p.protein_g === null ? '' : String(p.protein_g),
    fat_g: p.fat_g === null ? '' : String(p.fat_g),
    carbs_g: p.carbs_g === null ? '' : String(p.carbs_g),
  });
  const [name, setName] = useState(p.name);
  const save = useMutation({
    mutationFn: () =>
      api<{ check: string[] | null }>('PATCH', `/admin/content/products/${p.id}`, {
        name: name.trim(),
        nutrition: {
          calories: toNum(n.calories),
          protein_g: toNum(n.protein_g),
          fat_g: toNum(n.fat_g),
          carbs_g: toNum(n.carbs_g),
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['products'] });
      onDone();
    },
  });
  return (
    <tr>
      <td colSpan={7} className="bg-surface/50 px-2 py-3">
        <form
          className="grid gap-3 md:grid-cols-6 md:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="md:col-span-2">
            <Input label="Название" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <Input
            label="Ккал/100"
            inputMode="decimal"
            value={n.calories}
            onChange={(e) => setN({ ...n, calories: e.target.value })}
          />
          <Input
            label="Белки"
            inputMode="decimal"
            value={n.protein_g}
            onChange={(e) => setN({ ...n, protein_g: e.target.value })}
          />
          <Input
            label="Жиры"
            inputMode="decimal"
            value={n.fat_g}
            onChange={(e) => setN({ ...n, fat_g: e.target.value })}
          />
          <Input
            label="Углеводы"
            inputMode="decimal"
            value={n.carbs_g}
            onChange={(e) => setN({ ...n, carbs_g: e.target.value })}
          />
          <div className="flex gap-2 md:col-span-6">
            <Button type="submit" busy={save.isPending}>
              Сохранить
            </Button>
            <Button type="button" kind="ghost" onClick={onDone}>
              Отмена
            </Button>
            <span className="self-center text-xs text-muted">
              Пустое поле — значение неизвестно (не ноль).
            </span>
          </div>
          <div className="md:col-span-6">
            <ErrorText error={save.error} />
          </div>
        </form>
      </td>
    </tr>
  );
}

function ProductsCard() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [moderation, setModeration] = useState('');
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const params = new URLSearchParams();
  if (search) params.set('q', search);
  if (moderation) params.set('moderation', moderation);
  const list = useQuery({
    queryKey: ['products', search, moderation],
    queryFn: () => get<{ items: ProductRow[] }>(`/admin/content/products?${params.toString()}`),
  });
  const moderate = useMutation({
    mutationFn: (v: { id: string; s: keyof typeof MOD }) =>
      api('PATCH', `/admin/content/products/${v.id}`, { moderationStatus: v.s }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['products'] }),
  });
  const items = (list.data?.items ?? []).filter((p) => !onlyIssues || p.check.length > 0);
  return (
    <Card title="Продукты (на 100 г / 100 мл)">
      <form
        className="mb-3 grid gap-3 md:grid-cols-4 md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(q.trim());
        }}
      >
        <Input label="Название или бренд" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select
          label="Модерация"
          value={moderation}
          onChange={(e) => setModeration(e.target.value)}
          options={[
            { value: '', label: 'Все' },
            ...Object.entries(MOD).map(([value, label]) => ({ value, label })),
          ]}
        />
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            checked={onlyIssues}
            onChange={(e) => setOnlyIssues(e.target.checked)}
          />
          Только с замечаниями
        </label>
        <Button type="submit">Найти</Button>
      </form>
      {list.isLoading ? <Loading /> : null}
      <ErrorText error={list.error ?? moderate.error} />
      {list.data && items.length === 0 ? (
        <p className="text-sm text-muted">Ничего не нашли.</p>
      ) : null}
      {items.length > 0 ? (
        <Table head={['Продукт', 'Ккал', 'Б', 'Ж', 'У', 'Проверка', 'Модерация']}>
          {items.flatMap((p) => [
            <tr key={p.id}>
              <td className="px-2 py-2">
                <button
                  type="button"
                  className="text-left text-primary hover:underline"
                  onClick={() => setEditing(editing === p.id ? null : p.id)}
                >
                  {p.name}
                </button>
                <div className="text-xs text-muted">
                  {[p.brand, SOURCE[p.source] ?? p.source, p.source_license]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </td>
              <td className="px-2 py-2 tabular-nums">{num(p.calories)}</td>
              <td className="px-2 py-2 tabular-nums">{num(p.protein_g)}</td>
              <td className="px-2 py-2 tabular-nums">{num(p.fat_g)}</td>
              <td className="px-2 py-2 tabular-nums">{num(p.carbs_g)}</td>
              <td className="px-2 py-2 text-xs">
                {p.check.length ? (
                  <span className="text-warning">{p.check.join('; ')}</span>
                ) : (
                  <span className="text-success">в порядке</span>
                )}
              </td>
              <td className="px-2 py-2">
                <div className="flex items-center gap-2">
                  <Badge tone={MOD_TONE[p.moderation_status]}>{MOD[p.moderation_status]}</Badge>
                  {p.moderation_status !== 'approved' ? (
                    <Button
                      kind="ghost"
                      onClick={() => moderate.mutate({ id: p.id, s: 'approved' })}
                    >
                      ✓
                    </Button>
                  ) : null}
                  {p.moderation_status !== 'rejected' ? (
                    <Button
                      kind="ghost"
                      onClick={() => moderate.mutate({ id: p.id, s: 'rejected' })}
                    >
                      ✕
                    </Button>
                  ) : null}
                </div>
              </td>
            </tr>,
            editing === p.id ? (
              <ProductEditor key={`${p.id}-edit`} p={p} onDone={() => setEditing(null)} />
            ) : null,
          ])}
        </Table>
      ) : null}
    </Card>
  );
}

function RecipesCard() {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['recipes'],
    queryFn: () => get<{ items: RecipeRow[] }>('/admin/content/recipes'),
  });
  const status = useMutation({
    mutationFn: (v: { id: string; s: ExerciseStatus }) =>
      api('POST', `/admin/content/recipes/${v.id}/status`, { status: v.s }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['recipes'] }),
  });
  return (
    <Card title="Рецепты каталога">
      {list.isLoading ? <Loading /> : null}
      <ErrorText error={list.error ?? status.error} />
      {list.data && list.data.items.length === 0 ? (
        <p className="text-sm text-muted">Рецептов в каталоге нет.</p>
      ) : null}
      {list.data && list.data.items.length > 0 ? (
        <Table head={['Рецепт', 'Время', 'Порций', 'Статус']}>
          {list.data.items.map((r) => (
            <tr key={r.id}>
              <td className="px-2 py-2">
                {r.title_ru}
                {r.title_en ? <div className="text-xs text-muted">{r.title_en}</div> : null}
              </td>
              <td className="px-2 py-2 text-muted">
                {r.prep_time_min === null ? '—' : `${r.prep_time_min} мин`}
              </td>
              <td className="px-2 py-2 text-muted">{r.servings ?? '—'}</td>
              <td className="w-48 px-2 py-2">
                <Select
                  aria-label="Статус рецепта"
                  value={r.status}
                  onChange={(e) => status.mutate({ id: r.id, s: e.target.value as ExerciseStatus })}
                  options={Object.entries(RSTATUS).map(([value, label]) => ({ value, label }))}
                />
              </td>
            </tr>
          ))}
        </Table>
      ) : null}
    </Card>
  );
}

export function ProductsPage() {
  return (
    <>
      <h1 className="text-2xl font-bold">Питание</h1>
      <ProductsCard />
      <RecipesCard />
    </>
  );
}
