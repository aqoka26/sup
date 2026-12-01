import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorText, Loading, Table } from '../components/ui';
import { dt, get } from '../lib/api';
import type { ErrorLog, Health, Probe } from '../lib/types';

function ProbeBadge({ p }: { p: Probe }) {
  return (
    <Badge tone={p.ok ? (p.ms > 300 ? 'warn' : 'ok') : 'bad'}>
      {p.ok ? `${p.ms} мс` : 'ошибка'}
    </Badge>
  );
}

export function HealthPage() {
  const h = useQuery({
    queryKey: ['health'],
    queryFn: () => get<Health>('/admin/health'),
    refetchInterval: 30_000,
  });
  const errors = useQuery({
    queryKey: ['errors'],
    queryFn: () => get<{ items: ErrorLog[] }>('/admin/errors?limit=100'),
  });
  return (
    <>
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Состояние системы</h1>
        <Button kind="secondary" onClick={() => void Promise.all([h.refetch(), errors.refetch()])}>
          Обновить
        </Button>
      </div>
      {h.isLoading ? <Loading /> : null}
      <ErrorText error={h.error} />
      {h.data ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Инфраструктура">
            <ul className="space-y-2 text-sm">
              <li className="flex justify-between">
                <span className="text-muted">Окружение</span>
                <span>{h.data.env}</span>
              </li>
              <li className="flex justify-between">
                <span className="text-muted">База данных (D1)</span>
                <ProbeBadge p={h.data.d1} />
              </li>
              <li className="flex justify-between">
                <span className="text-muted">Хранилище (KV)</span>
                <ProbeBadge p={h.data.kv} />
              </li>
              <li className="flex justify-between">
                <span className="text-muted">Плановые задачи</span>
                <span>{h.data.lastCron?.at ? dt(h.data.lastCron.at) : 'ещё не запускались'}</span>
              </li>
              <li className="flex justify-between">
                <span className="text-muted">Время сервера</span>
                <span>{dt(h.data.time)}</span>
              </li>
            </ul>
            {(h.data.d1.error ?? h.data.kv.error) ? (
              <p className="mt-2 text-xs text-error">{h.data.d1.error ?? h.data.kv.error}</p>
            ) : null}
          </Card>
          <Card title="ИИ">
            <ul className="space-y-2 text-sm">
              <li className="flex justify-between">
                <span className="text-muted">Ключ Gemini</span>
                <Badge tone={h.data.ai.configured ? 'ok' : 'bad'}>
                  {h.data.ai.configured ? 'задан' : 'не задан'}
                </Badge>
              </li>
              <li className="flex justify-between">
                <span className="text-muted">Аварийное отключение</span>
                <Badge tone={h.data.ai.killSwitch ? 'bad' : 'ok'}>
                  {h.data.ai.killSwitch ? 'ИИ выключен' : 'нет'}
                </Badge>
              </li>
              <li className="flex justify-between">
                <span className="text-muted">AI Gateway</span>
                <span>{h.data.ai.gateway ? 'используется' : 'нет'}</span>
              </li>
            </ul>
            {h.data.rows ? (
              <ul className="mt-4 space-y-1 border-t border-divider pt-3 text-xs text-muted">
                {Object.entries(h.data.rows).map(([k, v]) => (
                  <li key={k} className="flex justify-between">
                    <span>{k}</span>
                    <span className="tabular-nums">{v}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>
        </div>
      ) : null}
      <Card title="Ошибки сервера (хранятся 30 дней)">
        {errors.isLoading ? <Loading /> : null}
        <ErrorText error={errors.error} />
        {errors.data && errors.data.items.length === 0 ? (
          <p className="text-sm text-muted">Ошибок нет.</p>
        ) : null}
        {errors.data && errors.data.items.length > 0 ? (
          <Table head={['Время', 'Запрос', 'Код', 'Сообщение', 'ID запроса']}>
            {errors.data.items.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap px-2 py-2">{dt(e.created_at)}</td>
                <td className="px-2 py-2 font-mono text-xs">
                  {e.method} {e.route}
                </td>
                <td className="px-2 py-2">
                  <Badge tone="bad">
                    {e.status} {e.code}
                  </Badge>
                </td>
                <td className="px-2 py-2 text-xs text-muted">{e.message ?? '—'}</td>
                <td className="px-2 py-2 font-mono text-xs text-muted">{e.request_id ?? '—'}</td>
              </tr>
            ))}
          </Table>
        ) : null}
      </Card>
    </>
  );
}
