import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Card, ErrorText, Loading, Select } from '../components/ui';
import { api, dt, get } from '../lib/api';
import type { Feedback, FeedbackKind, FeedbackStatus } from '../lib/types';

const KIND: Record<FeedbackKind, string> = {
  bug: 'Ошибка',
  feature: 'Предложение',
  content: 'Контент',
  account_deletion: 'Удаление аккаунта',
  other: 'Другое',
};
const STATUS: Record<FeedbackStatus, string> = {
  open: 'Новое',
  in_progress: 'В работе',
  closed: 'Закрыто',
};
const TONE = { open: 'warn', in_progress: 'primary', closed: 'muted' } as const;

export function FeedbackPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<'' | FeedbackStatus>('open');
  const [kind, setKind] = useState<'' | FeedbackKind>('');
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (kind) params.set('kind', kind);
  const q = useQuery({
    queryKey: ['feedback', status, kind],
    queryFn: () => get<{ items: Feedback[] }>(`/admin/feedback?${params.toString()}`),
  });
  const update = useMutation({
    mutationFn: (v: { id: string; status: FeedbackStatus }) =>
      api('PATCH', `/admin/feedback/${v.id}`, { status: v.status }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feedback'] }),
  });

  return (
    <>
      <h1 className="text-2xl font-bold">Обратная связь</h1>
      <div className="grid grid-cols-2 gap-3 md:w-1/2">
        <Select
          label="Статус"
          value={status}
          onChange={(e) => setStatus(e.target.value as '' | FeedbackStatus)}
          options={[
            { value: '', label: 'Все' },
            ...Object.entries(STATUS).map(([value, label]) => ({ value, label })),
          ]}
        />
        <Select
          label="Тип"
          value={kind}
          onChange={(e) => setKind(e.target.value as '' | FeedbackKind)}
          options={[
            { value: '', label: 'Все' },
            ...Object.entries(KIND).map(([value, label]) => ({ value, label })),
          ]}
        />
      </div>
      {q.isLoading ? <Loading /> : null}
      <ErrorText error={q.error ?? update.error} />
      {q.data && q.data.items.length === 0 ? (
        <p className="text-sm text-muted">Обращений нет.</p>
      ) : null}
      {q.data?.items.map((f) => (
        <Card key={f.id}>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
            <Badge tone={TONE[f.status]}>{STATUS[f.status]}</Badge>
            <Badge>{KIND[f.kind]}</Badge>
            <span className="text-muted">{dt(f.created_at)}</span>
            <span className="text-muted">
              · {f.user_email ?? f.contact_email ?? 'без контакта'}
            </span>
          </div>
          <p className="whitespace-pre-wrap text-sm">{f.message}</p>
          <div className="mt-3 w-48">
            <Select
              aria-label="Изменить статус"
              value={f.status}
              disabled={update.isPending}
              onChange={(e) =>
                update.mutate({ id: f.id, status: e.target.value as FeedbackStatus })
              }
              options={Object.entries(STATUS).map(([value, label]) => ({ value, label }))}
            />
          </div>
        </Card>
      ))}
    </>
  );
}
