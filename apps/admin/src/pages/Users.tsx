import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Badge, Button, Card, ErrorText, Input, Loading, Select, Table } from '../components/ui';
import { api, dt, get, usd } from '../lib/api';
import type { AdminMe, UserDetail, UserLimits, UserListItem } from '../lib/types';

const STATUS_LABEL: Record<string, string> = {
  active: 'активен',
  blocked: 'заблокирован',
  pending_deletion: 'ожидает удаления',
};
const ROLE_LABEL: Record<string, string> = {
  user: 'пользователь',
  moderator: 'модератор',
  admin: 'администратор',
  owner: 'владелец',
};
const COUNT_LABEL: Record<string, string> = {
  workouts: 'Тренировки',
  food_entries: 'Записи питания',
  measurements: 'Замеры',
  ai_conversations: 'Диалоги с ИИ',
  files: 'Файлы',
};
const PAGE = 50;

function StatusBadge({ s }: { s: string }) {
  return (
    <Badge tone={s === 'active' ? 'ok' : s === 'blocked' ? 'bad' : 'warn'}>
      {STATUS_LABEL[s] ?? s}
    </Badge>
  );
}

export function UsersPage() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [role, setRole] = useState('');
  const [offset, setOffset] = useState(0);
  const params = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
  if (search) params.set('q', search);
  if (status) params.set('status', status);
  if (role) params.set('role', role);
  const list = useQuery({
    queryKey: ['users', search, status, role, offset],
    queryFn: () =>
      get<{ items: UserListItem[]; hasMore: boolean }>(`/admin/users?${params.toString()}`),
  });
  return (
    <>
      <h1 className="text-2xl font-bold">Пользователи</h1>
      <p className="text-sm text-muted">
        Видны учётные данные, роли, лимиты и количество записей. Содержимое дневников, фото,
        переписка с ИИ и данные о здоровье в панели недоступны.
      </p>
      <form
        className="grid gap-3 md:grid-cols-4 md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setOffset(0);
          setSearch(q.trim());
        }}
      >
        <Input label="Email или ID" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select
          label="Статус"
          value={status}
          onChange={(e) => {
            setOffset(0);
            setStatus(e.target.value);
          }}
          options={[
            { value: '', label: 'Все' },
            ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })),
          ]}
        />
        <Select
          label="Роль"
          value={role}
          onChange={(e) => {
            setOffset(0);
            setRole(e.target.value);
          }}
          options={[
            { value: '', label: 'Все' },
            ...Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label })),
          ]}
        />
        <Button type="submit">Найти</Button>
      </form>
      <Card>
        {list.isLoading ? <Loading /> : null}
        <ErrorText error={list.error} />
        {list.data && list.data.items.length === 0 ? (
          <p className="text-sm text-muted">Никого не нашли.</p>
        ) : null}
        {list.data && list.data.items.length > 0 ? (
          <Table head={['Email', 'Статус', 'Роли', 'Регистрация', 'Был в сети']}>
            {list.data.items.map((u) => (
              <tr key={u.id}>
                <td className="px-2 py-2">
                  <Link to={`/users/${u.id}`} className="text-primary hover:underline">
                    {u.email ?? (u.isGuest ? 'Гость' : u.id.slice(0, 8))}
                  </Link>
                </td>
                <td className="px-2 py-2">
                  <StatusBadge s={u.status} />
                </td>
                <td className="px-2 py-2 text-xs text-muted">
                  {u.roles
                    .filter((r) => r !== 'user')
                    .map((r) => ROLE_LABEL[r] ?? r)
                    .join(', ') || '—'}
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-muted">{dt(u.createdAt)}</td>
                <td className="whitespace-nowrap px-2 py-2 text-muted">{dt(u.lastSeenAt)}</td>
              </tr>
            ))}
          </Table>
        ) : null}
        <div className="mt-3 flex gap-2">
          <Button
            kind="secondary"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - PAGE))}
          >
            Назад
          </Button>
          <Button
            kind="secondary"
            disabled={!list.data?.hasMore}
            onClick={() => setOffset(offset + PAGE)}
          >
            Дальше
          </Button>
        </div>
      </Card>
    </>
  );
}

const LIMIT_FIELDS: { key: keyof UserLimits; label: string; money?: boolean }[] = [
  { key: 'dailyRequests', label: 'Запросов в день' },
  { key: 'dailyPhotoAnalyses', label: 'Фотоанализов в день' },
  { key: 'dailyVideoAnalyses', label: 'Видеоанализов в день' },
  { key: 'dailyBudgetMicros', label: 'Бюджет в день, $', money: true },
  { key: 'monthlyBudgetMicros', label: 'Бюджет в месяц, $', money: true },
];

function LimitsForm({ user }: { user: UserDetail }) {
  const qc = useQueryClient();
  const initial = Object.fromEntries(
    LIMIT_FIELDS.map((f) => {
      const v = user.aiLimits?.[f.key] ?? null;
      return [f.key, v === null ? '' : String(f.money ? v / 1e6 : v)];
    }),
  ) as Record<keyof UserLimits, string>;
  const [form, setForm] = useState(initial);
  const save = useMutation({
    mutationFn: (limits: UserLimits | null) =>
      api('PUT', `/admin/users/${user.id}/limits`, { limits }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['user', user.id] }),
  });
  const toLimits = (): UserLimits => {
    const out = {} as UserLimits;
    for (const f of LIMIT_FIELDS) {
      const s = form[f.key].trim().replace(',', '.');
      out[f.key] = s === '' ? null : Math.round(Number(s) * (f.money ? 1e6 : 1));
    }
    return out;
  };
  return (
    <Card title="Лимиты ИИ">
      <p className="mb-3 text-xs text-muted">Пустое поле — значение по умолчанию.</p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(toLimits());
        }}
      >
        <div className="grid gap-3 md:grid-cols-3">
          {LIMIT_FIELDS.map((f) => {
            const def = user.defaultLimits[f.key];
            return (
              <Input
                key={f.key}
                label={f.label}
                inputMode="decimal"
                placeholder={`по умолчанию ${f.money ? (def / 1e6).toString() : def}`}
                value={form[f.key]}
                onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              />
            );
          })}
        </div>
        <ErrorText error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" busy={save.isPending}>
            Сохранить
          </Button>
          <Button
            type="button"
            kind="secondary"
            disabled={!user.aiLimits}
            onClick={() => {
              setForm(
                Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, ''])) as Record<
                  keyof UserLimits,
                  string
                >,
              );
              save.mutate(null);
            }}
          >
            Сбросить к умолчаниям
          </Button>
        </div>
      </form>
    </Card>
  );
}

function RolesForm({ user }: { user: UserDetail }) {
  const qc = useQueryClient();
  const [roles, setRoles] = useState(user.roles.filter((r) => r !== 'owner'));
  const save = useMutation({
    mutationFn: () => api('PUT', `/admin/users/${user.id}/roles`, { roles }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['user', user.id] }),
  });
  if (user.roles.includes('owner')) return null;
  return (
    <Card title="Роли (только владелец)">
      <div className="flex flex-wrap gap-4 text-sm">
        {(['moderator', 'admin'] as const).map((r) => (
          <label key={r} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={roles.includes(r)}
              onChange={(e) =>
                setRoles(e.target.checked ? [...roles, r] : roles.filter((x) => x !== r))
              }
            />
            {ROLE_LABEL[r]}
          </label>
        ))}
      </div>
      {!user.mfaEnabled && roles.some((r) => r !== 'user') ? (
        <p className="mt-2 text-xs text-warning">
          Сотруднику нужно будет включить двухфакторную защиту при первом входе.
        </p>
      ) : null}
      <ErrorText error={save.error} />
      <Button className="mt-3" busy={save.isPending} onClick={() => save.mutate()}>
        Сохранить роли
      </Button>
    </Card>
  );
}

function DangerZone({ user }: { user: UserDetail }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [confirmEmail, setConfirmEmail] = useState('');
  const refresh = () => void qc.invalidateQueries({ queryKey: ['user', user.id] });
  const status = useMutation({
    mutationFn: (s: 'active' | 'blocked') =>
      api('PATCH', `/admin/users/${user.id}/status`, { status: s }),
    onSuccess: refresh,
  });
  const revoke = useMutation({
    mutationFn: () =>
      api<{ revoked: number }>('POST', `/admin/users/${user.id}/sessions/revoke`, {}),
    onSuccess: refresh,
  });
  const del = useMutation({
    mutationFn: () => api('POST', `/admin/users/${user.id}/delete`, { confirmEmail }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['users'] });
      void nav('/users');
    },
  });
  const isStaff = user.roles.some((r) => r !== 'user');
  return (
    <Card title="Доступ и удаление">
      <div className="flex flex-wrap gap-2">
        {user.status === 'blocked' ? (
          <Button kind="secondary" busy={status.isPending} onClick={() => status.mutate('active')}>
            Разблокировать
          </Button>
        ) : (
          <Button
            kind="danger"
            busy={status.isPending}
            onClick={() => {
              if (window.confirm('Заблокировать? Все сессии будут завершены.'))
                status.mutate('blocked');
            }}
          >
            Заблокировать
          </Button>
        )}
        <Button kind="secondary" busy={revoke.isPending} onClick={() => revoke.mutate()}>
          Завершить все сессии
        </Button>
      </div>
      {revoke.data ? (
        <p className="mt-2 text-xs text-muted">Завершено сессий: {revoke.data.revoked}</p>
      ) : null}
      <ErrorText error={status.error ?? revoke.error} />
      {!isStaff && user.email ? (
        <form
          className="mt-6 space-y-2 border-t border-divider pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            del.mutate();
          }}
        >
          <p className="text-sm">
            Окончательное удаление аккаунта и всех данных, включая файлы. Отменить нельзя. Для
            подтверждения введи email пользователя.
          </p>
          <Input
            value={confirmEmail}
            onChange={(e) => setConfirmEmail(e.target.value)}
            placeholder={user.email}
          />
          <ErrorText error={del.error} />
          <Button
            kind="danger"
            type="submit"
            busy={del.isPending}
            disabled={confirmEmail.trim().toLowerCase() !== user.email.toLowerCase()}
          >
            Удалить навсегда
          </Button>
        </form>
      ) : null}
    </Card>
  );
}

export function UserPage({ me }: { me: AdminMe }) {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: ['user', id],
    queryFn: () => get<UserDetail>(`/admin/users/${id}`),
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorText error={q.error} />;
  const u = q.data!;
  const self = u.id === me.id;
  return (
    <>
      <Link to="/users" className="text-sm text-muted hover:text-white">
        ← Пользователи
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{u.email ?? (u.isGuest ? 'Гость' : u.id)}</h1>
        <StatusBadge s={u.status} />
        {u.roles
          .filter((r) => r !== 'user')
          .map((r) => (
            <Badge key={r} tone="primary">
              {ROLE_LABEL[r] ?? r}
            </Badge>
          ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Аккаунт">
          <ul className="space-y-1 text-sm">
            <li className="flex justify-between gap-2">
              <span className="text-muted">ID</span>
              <span className="font-mono text-xs">{u.id}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted">Email подтверждён</span>
              <span>{u.emailVerified ? 'да' : 'нет'}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted">Двухфакторная защита</span>
              <span>{u.mfaEnabled ? 'включена' : 'нет'}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted">Регистрация</span>
              <span>{dt(u.createdAt)}</span>
            </li>
            <li className="flex justify-between">
              <span className="text-muted">Был в сети</span>
              <span>{dt(u.lastSeenAt)}</span>
            </li>
          </ul>
        </Card>
        <Card title="Объём данных (без содержимого)">
          <ul className="space-y-1 text-sm">
            {Object.entries(u.counts ?? {}).map(([k, v]) => (
              <li key={k} className="flex justify-between">
                <span className="text-muted">{COUNT_LABEL[k] ?? k}</span>
                <span className="tabular-nums">{v}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 border-t border-divider pt-3 text-xs text-muted">
            ИИ за 30 дней:{' '}
            {Object.keys(u.aiUsage30d).length
              ? Object.entries(u.aiUsage30d)
                  .map(([k, v]) => `${k} ${v}`)
                  .join(', ')
              : 'не использовал'}
          </div>
        </Card>
      </div>
      <Card title={`Активные сессии (${u.sessions.length})`}>
        {u.sessions.length === 0 ? (
          <p className="text-sm text-muted">Нет активных сессий.</p>
        ) : (
          <Table head={['Устройство', 'Платформа', 'Вход', 'Последняя активность']}>
            {u.sessions.map((s) => (
              <tr key={s.id}>
                <td className="px-2 py-2">{s.device_name ?? '—'}</td>
                <td className="px-2 py-2 text-muted">{s.platform ?? '—'}</td>
                <td className="whitespace-nowrap px-2 py-2 text-muted">{dt(s.created_at)}</td>
                <td className="whitespace-nowrap px-2 py-2 text-muted">{dt(s.last_used_at)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <LimitsForm key={JSON.stringify(u.aiLimits)} user={u} />
      <p className="text-xs text-muted">
        Сейчас по умолчанию: {u.defaultLimits.dailyRequests} запросов в день, бюджет{' '}
        {usd(u.defaultLimits.dailyBudgetMicros)} в день.
      </p>
      {me.level === 'owner' && !self ? <RolesForm key={u.roles.join()} user={u} /> : null}
      {!self ? <DangerZone user={u} /> : null}
    </>
  );
}
