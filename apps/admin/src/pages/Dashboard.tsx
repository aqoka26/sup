import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Card, ErrorText, Loading, Stat } from '../components/ui';
import { get } from '../lib/api';
import type { Dashboard } from '../lib/types';

const JOB_LABEL: Record<string, string> = {
  queued: 'в очереди',
  running: 'в работе',
  succeeded: 'готово',
  failed: 'ошибка',
  cancelled: 'отменено',
};

export function DashboardPage() {
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => get<Dashboard>('/admin/dashboard'),
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorText error={q.error} />;
  const d = q.data!;
  const maxReq = Math.max(1, ...d.ai.byDay.map((x) => x.requests));
  return (
    <>
      <h1 className="text-2xl font-bold">Сводка</h1>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label="Пользователи"
          value={d.users.total}
          hint={`гостей ${d.users.guests}, заблокировано ${d.users.blocked}`}
        />
        <Stat
          label="Активны за сутки"
          value={d.users.active1d}
          hint={`7 дн.: ${d.users.active7d}, 30 дн.: ${d.users.active30d}`}
        />
        <Stat
          label="Новые за 7 дней"
          value={d.users.new7d}
          hint={`за 30 дней: ${d.users.new30d}`}
        />
        <Stat
          label="Ошибки сервера"
          value={d.errors.last24h}
          hint={`за 7 дней: ${d.errors.last7d}`}
        />
        <Stat
          label="ИИ сегодня"
          value={d.ai.today.requests}
          hint={`$${d.ai.today.costUsd.toFixed(4)}`}
        />
        <Stat
          label="ИИ за неделю"
          value={d.ai.week.requests}
          hint={`$${d.ai.week.costUsd.toFixed(2)}`}
        />
        <Stat
          label="Токены сегодня"
          value={d.ai.today.inputTokens + d.ai.today.outputTokens}
          hint={`вход ${d.ai.today.inputTokens}, выход ${d.ai.today.outputTokens}`}
        />
        <Stat
          label="Ждут внимания"
          value={d.pending.feedback + d.pending.deletionRequests}
          hint={`обращения ${d.pending.feedback}, удаление ${d.pending.deletionRequests}`}
        />
      </div>
      <Card title="Запросы к ИИ за 14 дней">
        {d.ai.byDay.length === 0 ? (
          <p className="text-sm text-muted">Запросов не было.</p>
        ) : (
          <div className="flex h-40 items-end gap-1" role="img" aria-label="Запросы к ИИ по дням">
            {d.ai.byDay.map((x) => (
              <div
                key={x.date}
                className="flex flex-1 flex-col items-center gap-1"
                title={`${x.date}: ${x.requests} запросов, $${x.costUsd.toFixed(4)}`}
              >
                <div
                  className="w-full rounded-t bg-primary/80"
                  style={{ height: `${(x.requests / maxReq) * 120}px` }}
                />
                <span className="text-[10px] text-muted">{x.date.slice(8)}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Задачи ИИ за неделю">
          {Object.keys(d.jobs).length === 0 ? (
            <p className="text-sm text-muted">Задач не было.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {Object.entries(d.jobs).map(([k, v]) => (
                <li key={k} className="flex justify-between">
                  <span className="text-muted">{JOB_LABEL[k] ?? k}</span>
                  <span className="tabular-nums">{v}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Каталоги">
          {d.catalog ? (
            <ul className="space-y-1 text-sm">
              <li className="flex justify-between">
                <Link to="/exercises" className="text-muted hover:text-white">
                  Упражнения опубликовано
                </Link>
                <span className="tabular-nums">{d.catalog.exercises}</span>
              </li>
              <li className="flex justify-between">
                <span className="text-muted">Черновики упражнений</span>
                <span className="tabular-nums">{d.catalog.exercise_drafts}</span>
              </li>
              <li className="flex justify-between">
                <Link to="/nutrition" className="text-muted hover:text-white">
                  Продукты каталога
                </Link>
                <span className="tabular-nums">{d.catalog.products}</span>
              </li>
              <li className="flex justify-between">
                <span className="text-muted">Продукты на модерации</span>
                <span className="tabular-nums">{d.catalog.products_pending}</span>
              </li>
              <li className="flex justify-between">
                <span className="text-muted">Рецепты</span>
                <span className="tabular-nums">{d.catalog.recipes}</span>
              </li>
            </ul>
          ) : (
            <p className="text-sm text-muted">Нет данных.</p>
          )}
        </Card>
      </div>
    </>
  );
}
