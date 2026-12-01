import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, ErrorText, Input, Loading, Table, TextArea } from '../components/ui';
import { api, dt, get } from '../lib/api';
import type { Flag } from '../lib/types';

function parseRules(s: string): Record<string, unknown> | null {
  if (!s.trim()) return null;
  const v = JSON.parse(s) as unknown;
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    throw new Error('Правила должны быть JSON-объектом');
  return v as Record<string, unknown>;
}

export function FlagsPage({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['flags'],
    queryFn: () => get<{ items: Flag[] }>('/admin/flags'),
  });
  const [key, setKey] = useState('');
  const [rules, setRules] = useState('');
  const save = useMutation({
    mutationFn: (v: { key: string; enabled: boolean; rules: Record<string, unknown> | null }) =>
      api('PUT', `/admin/flags/${encodeURIComponent(v.key)}`, {
        enabled: v.enabled,
        rules: v.rules,
      }),
    onSuccess: () => {
      setKey('');
      setRules('');
      void qc.invalidateQueries({ queryKey: ['flags'] });
    },
  });
  const remove = useMutation({
    mutationFn: (k: string) => api('DELETE', `/admin/flags/${encodeURIComponent(k)}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['flags'] }),
  });
  const [ruleError, setRuleError] = useState<string | null>(null);

  return (
    <>
      <h1 className="text-2xl font-bold">Флаги функций</h1>
      <Card>
        {q.isLoading ? <Loading /> : null}
        <ErrorText error={q.error ?? remove.error} />
        {q.data && q.data.items.length === 0 ? (
          <p className="text-sm text-muted">Флагов пока нет.</p>
        ) : null}
        {q.data && q.data.items.length > 0 ? (
          <Table head={['Ключ', 'Состояние', 'Правила', 'Изменён', '']}>
            {q.data.items.map((f) => (
              <tr key={f.key}>
                <td className="px-2 py-2 font-mono text-xs">{f.key}</td>
                <td className="px-2 py-2">
                  <Badge tone={f.enabled ? 'ok' : 'muted'}>
                    {f.enabled ? 'включён' : 'выключен'}
                  </Badge>
                </td>
                <td className="max-w-xs truncate px-2 py-2 font-mono text-xs text-muted">
                  {f.rules_json ?? '—'}
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-muted">{dt(f.updated_at)}</td>
                <td className="whitespace-nowrap px-2 py-2 text-right">
                  {canEdit ? (
                    <span className="inline-flex gap-2">
                      <Button
                        kind="secondary"
                        onClick={() =>
                          save.mutate({
                            key: f.key,
                            enabled: !f.enabled,
                            rules: f.rules_json
                              ? (JSON.parse(f.rules_json) as Record<string, unknown>)
                              : null,
                          })
                        }
                      >
                        {f.enabled ? 'Выключить' : 'Включить'}
                      </Button>
                      <Button
                        kind="danger"
                        onClick={() => {
                          if (window.confirm(`Удалить флаг ${f.key}?`)) remove.mutate(f.key);
                        }}
                      >
                        Удалить
                      </Button>
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </Table>
        ) : null}
      </Card>
      {canEdit ? (
        <Card title="Новый флаг">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setRuleError(null);
              try {
                save.mutate({ key: key.trim(), enabled: false, rules: parseRules(rules) });
              } catch (err) {
                setRuleError(err instanceof Error ? err.message : 'Неверный JSON');
              }
            }}
          >
            <Input
              label="Ключ (латиница, цифры, . _ -)"
              pattern="[a-z0-9_.\-]{2,64}"
              required
              value={key}
              onChange={(e) => setKey(e.target.value.toLowerCase())}
            />
            <TextArea
              label="Правила (JSON, необязательно)"
              rows={3}
              placeholder='{"platforms": ["android"], "percent": 10}'
              value={rules}
              onChange={(e) => setRules(e.target.value)}
            />
            {ruleError ? <p className="text-sm text-error">{ruleError}</p> : null}
            <ErrorText error={save.error} />
            <Button type="submit" busy={save.isPending}>
              Создать выключенным
            </Button>
          </form>
        </Card>
      ) : (
        <p className="text-sm text-muted">Менять флаги может администратор.</p>
      )}
    </>
  );
}
