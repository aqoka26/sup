import { useInfiniteQuery } from '@tanstack/react-query';
import { Button, Card, ErrorText, Loading, Table } from '../components/ui';
import { dt, get } from '../lib/api';
import type { AuditEntry } from '../lib/types';

const PAGE = 100;

export function AuditPage() {
  const q = useInfiniteQuery({
    queryKey: ['audit'],
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      get<{ items: AuditEntry[] }>(
        `/admin/audit?limit=${PAGE}${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    getNextPageParam: (last) =>
      last.items.length === PAGE ? last.items[last.items.length - 1]!.created_at : undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <h1 className="text-2xl font-bold">Журнал действий</h1>
      <Card>
        {q.isLoading ? <Loading /> : null}
        <ErrorText error={q.error} />
        {!q.isLoading && rows.length === 0 ? (
          <p className="text-sm text-muted">Записей нет.</p>
        ) : null}
        {rows.length > 0 ? (
          <Table head={['Время', 'Кто', 'Действие', 'Объект', 'Подробности']}>
            {rows.map((a) => (
              <tr key={a.id}>
                <td className="whitespace-nowrap px-2 py-2">{dt(a.created_at)}</td>
                <td className="px-2 py-2">{a.actor_email ?? a.actor_id ?? 'система'}</td>
                <td className="px-2 py-2 font-mono text-xs">{a.action}</td>
                <td className="px-2 py-2 font-mono text-xs text-muted">
                  {a.target_type ? `${a.target_type}:${a.target_id ?? ''}` : '—'}
                </td>
                <td
                  className="max-w-xs truncate px-2 py-2 font-mono text-xs text-muted"
                  title={a.details_json ?? ''}
                >
                  {a.details_json ?? '—'}
                </td>
              </tr>
            ))}
          </Table>
        ) : null}
        {q.hasNextPage ? (
          <div className="mt-3">
            <Button
              kind="secondary"
              busy={q.isFetchingNextPage}
              onClick={() => void q.fetchNextPage()}
            >
              Показать ещё
            </Button>
          </div>
        ) : null}
      </Card>
    </>
  );
}
