import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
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
import { api, dt, get, usd } from '../lib/api';
import type {
  AiLimits,
  AiSettings,
  AiUsage,
  ModelConfig,
  PromptDetail,
  PromptSummary,
  PromptTest,
} from '../lib/types';

const TASKS: Record<string, string> = {
  chat: 'Чат с тренером',
  vision: 'Фото (еда, этикетки)',
  video: 'Видео техники',
  structured: 'Структурированные ответы',
  complex: 'Сложные задачи (планы, отчёты)',
};
const PROMPT_LABEL: Record<string, string> = {
  FITNESS_COACH: 'Тренер (чат)',
  FOOD_VISION: 'Распознавание еды',
  WORKOUT_PLAN_GENERATOR: 'Программа тренировок',
  MEAL_PLAN_GENERATOR: 'План питания',
  VIDEO_TECHNIQUE_ANALYZER: 'Разбор техники по видео',
  PROGRESS_ANALYZER: 'Отчёт о прогрессе',
  FRIDGE_ANALYZER: 'Рецепты из холодильника',
  VOICE_COMMAND_PARSER: 'Голосовые команды',
};

function KillSwitch({ s }: { s: AiSettings }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (enabled: boolean) => api('PUT', '/admin/ai/kill-switch', { enabled }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ai-settings'] }),
  });
  return (
    <Card title="Аварийное отключение">
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={s.killSwitch ? 'bad' : 'ok'}>
          {s.killSwitch ? 'ИИ выключен для всех' : 'ИИ работает'}
        </Badge>
        <Button
          kind={s.killSwitch ? 'primary' : 'danger'}
          busy={m.isPending}
          onClick={() => {
            if (s.killSwitch || window.confirm('Выключить все функции ИИ для всех пользователей?'))
              m.mutate(!s.killSwitch);
          }}
        >
          {s.killSwitch ? 'Включить ИИ' : 'Выключить ИИ'}
        </Button>
      </div>
      <ErrorText error={m.error} />
    </Card>
  );
}

function ModelRow({
  task,
  cfg,
  fallback,
}: {
  task: string;
  cfg: ModelConfig | undefined;
  fallback: string;
}) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    modelId: cfg?.model_id ?? fallback,
    input: String(cfg?.input_price_micros ?? 0),
    output: String(cfg?.output_price_micros ?? 0),
    enabled: cfg ? cfg.enabled === 1 : true,
  });
  const m = useMutation({
    mutationFn: () =>
      api('PUT', `/admin/ai/models/${task}`, {
        modelId: f.modelId.trim(),
        inputPriceMicros: Math.round(Number(f.input)),
        outputPriceMicros: Math.round(Number(f.output)),
        enabled: f.enabled,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ai-settings'] }),
  });
  return (
    <tr>
      <td className="px-2 py-2">
        {TASKS[task] ?? task}
        {!cfg ? <div className="text-xs text-muted">встроенная настройка</div> : null}
      </td>
      <td className="px-2 py-2">
        <Input
          aria-label="Модель"
          value={f.modelId}
          onChange={(e) => setF({ ...f, modelId: e.target.value })}
        />
      </td>
      <td className="w-28 px-2 py-2">
        <Input
          aria-label="Цена входа"
          inputMode="numeric"
          value={f.input}
          onChange={(e) => setF({ ...f, input: e.target.value })}
        />
      </td>
      <td className="w-28 px-2 py-2">
        <Input
          aria-label="Цена выхода"
          inputMode="numeric"
          value={f.output}
          onChange={(e) => setF({ ...f, output: e.target.value })}
        />
      </td>
      <td className="px-2 py-2">
        <input
          type="checkbox"
          aria-label="Включено"
          checked={f.enabled}
          onChange={(e) => setF({ ...f, enabled: e.target.checked })}
        />
      </td>
      <td className="px-2 py-2">
        <Button kind="secondary" busy={m.isPending} onClick={() => m.mutate()}>
          Сохранить
        </Button>
        {m.error ? <ErrorText error={m.error} /> : null}
      </td>
    </tr>
  );
}

const LIMIT_FIELDS: { key: keyof AiLimits; label: string; money?: boolean }[] = [
  { key: 'dailyRequests', label: 'Запросов в день' },
  { key: 'dailyPhotoAnalyses', label: 'Фотоанализов в день' },
  { key: 'dailyVideoAnalyses', label: 'Видеоанализов в день' },
  { key: 'dailyBudgetMicros', label: 'Бюджет на человека в день, $', money: true },
  { key: 'monthlyBudgetMicros', label: 'Бюджет на человека в месяц, $', money: true },
  { key: 'maxConcurrentJobs', label: 'Одновременных задач' },
];

function LimitsCard({ s }: { s: AiSettings }) {
  const qc = useQueryClient();
  const [f, setF] = useState(
    Object.fromEntries(
      LIMIT_FIELDS.map((x) => [x.key, String(x.money ? s.limits[x.key] / 1e6 : s.limits[x.key])]),
    ) as Record<keyof AiLimits, string>,
  );
  const [budget, setBudget] = useState(String(s.globalDailyBudgetMicros / 1e6));
  const save = useMutation({
    mutationFn: () =>
      api(
        'PUT',
        '/admin/ai/limits',
        Object.fromEntries(
          LIMIT_FIELDS.map((x) => [
            x.key,
            Math.round(Number(f[x.key].replace(',', '.')) * (x.money ? 1e6 : 1)),
          ]),
        ),
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ai-settings'] }),
  });
  const saveBudget = useMutation({
    mutationFn: () =>
      api('PUT', '/admin/ai/global-budget', {
        dailyMicros: Math.round(Number(budget.replace(',', '.')) * 1e6),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ai-settings'] }),
  });
  return (
    <Card title="Лимиты по умолчанию">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid gap-3 md:grid-cols-3">
          {LIMIT_FIELDS.map((x) => (
            <Input
              key={x.key}
              label={x.label}
              inputMode="decimal"
              required
              value={f[x.key]}
              onChange={(e) => setF({ ...f, [x.key]: e.target.value })}
            />
          ))}
        </div>
        <ErrorText error={save.error} />
        <Button type="submit" busy={save.isPending}>
          Сохранить лимиты
        </Button>
      </form>
      <form
        className="mt-6 flex flex-wrap items-end gap-3 border-t border-divider pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          saveBudget.mutate();
        }}
      >
        <div className="w-60">
          <Input
            label="Общий бюджет в день, $ (0 — без лимита)"
            inputMode="decimal"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </div>
        <Button type="submit" kind="secondary" busy={saveBudget.isPending}>
          Сохранить
        </Button>
        <ErrorText error={saveBudget.error} />
      </form>
    </Card>
  );
}

function UsageCard() {
  const [days, setDays] = useState('30');
  const q = useQuery({
    queryKey: ['ai-usage', days],
    queryFn: () => get<AiUsage>(`/admin/ai/usage?days=${days}`),
  });
  const total = q.data?.byDay.reduce((a, d) => ({ r: a.r + d.requests, c: a.c + d.cost_micros }), {
    r: 0,
    c: 0,
  });
  return (
    <Card
      title="Расход"
      right={
        <div className="w-32">
          <Select
            aria-label="Период"
            value={days}
            onChange={(e) => setDays(e.target.value)}
            options={[
              { value: '7', label: '7 дней' },
              { value: '30', label: '30 дней' },
              { value: '90', label: '90 дней' },
            ]}
          />
        </div>
      }
    >
      {q.isLoading ? <Loading /> : null}
      <ErrorText error={q.error} />
      {q.data && total ? (
        <div className="space-y-4">
          <p className="text-sm">
            Всего {total.r} запросов на {usd(total.c)} с {q.data.from}.
          </p>
          <div className="grid gap-4 md:grid-cols-2">
            <Table head={['Функция', 'Запросов', 'Стоимость']}>
              {q.data.byFeature.map((r) => (
                <tr key={r.feature}>
                  <td className="px-2 py-1.5">{r.feature}</td>
                  <td className="px-2 py-1.5 tabular-nums">{r.requests}</td>
                  <td className="px-2 py-1.5 tabular-nums">{usd(r.cost_micros)}</td>
                </tr>
              ))}
            </Table>
            <Table head={['Модель', 'Запросов', 'Токены вход/выход']}>
              {q.data.byModel.map((r) => (
                <tr key={r.model}>
                  <td className="px-2 py-1.5 font-mono text-xs">{r.model}</td>
                  <td className="px-2 py-1.5 tabular-nums">{r.requests}</td>
                  <td className="px-2 py-1.5 tabular-nums">
                    {r.input_tokens} / {r.output_tokens}
                  </td>
                </tr>
              ))}
            </Table>
          </div>
          <Table head={['День', 'Запросов', 'Пользователей', 'Токены', 'Стоимость']}>
            {[...q.data.byDay].reverse().map((d) => (
              <tr key={d.date}>
                <td className="px-2 py-1.5">{d.date}</td>
                <td className="px-2 py-1.5 tabular-nums">{d.requests}</td>
                <td className="px-2 py-1.5 tabular-nums">{d.users}</td>
                <td className="px-2 py-1.5 tabular-nums">{d.input_tokens + d.output_tokens}</td>
                <td className="px-2 py-1.5 tabular-nums">{usd(d.cost_micros)}</td>
              </tr>
            ))}
          </Table>
        </div>
      ) : null}
    </Card>
  );
}

function PromptEditor({ k, onClose }: { k: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['prompt', k],
    queryFn: () => get<PromptDetail>(`/admin/ai/prompts/${k}`),
  });
  const [draft, setDraft] = useState<string | null>(null);
  const [input, setInput] = useState(
    'Составь мне короткую тренировку на 20 минут дома без инвентаря.',
  );
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['prompt', k] });
    void qc.invalidateQueries({ queryKey: ['prompts'] });
  };
  const create = useMutation({
    mutationFn: () =>
      api<{ version: number }>('POST', `/admin/ai/prompts/${k}`, { content: draft }),
    onSuccess: refresh,
  });
  const activate = useMutation({
    mutationFn: (version: number | null) =>
      api('POST', `/admin/ai/prompts/${k}/activate`, { version }),
    onSuccess: refresh,
  });
  const test = useMutation({
    mutationFn: () =>
      api<PromptTest>('POST', `/admin/ai/prompts/${k}/test`, {
        content: draft ?? undefined,
        input,
      }),
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorText error={q.error} />;
  const d = q.data!;
  const active = d.versions.find((v) => v.is_active === 1);
  const text = draft ?? active?.content ?? d.builtin;
  return (
    <Card
      title={`Промпт ${PROMPT_LABEL[k] ?? k}`}
      right={
        <Button kind="ghost" onClick={onClose}>
          Закрыть
        </Button>
      }
    >
      <div className="space-y-3">
        <TextArea rows={16} value={text} onChange={(e) => setDraft(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button
            busy={create.isPending}
            disabled={draft === null || draft.trim().length < 50}
            onClick={() => create.mutate()}
          >
            Сохранить как новую версию
          </Button>
          <Button kind="ghost" disabled={draft === null} onClick={() => setDraft(null)}>
            Отменить правки
          </Button>
        </div>
        <p className="text-xs text-muted">
          Новая версия сохраняется выключенной. Сначала проверь её, потом включи.
        </p>
        <ErrorText error={create.error} />
        <div className="space-y-2 border-t border-divider pt-3">
          <Input
            label="Тестовое сообщение (без данных пользователей)"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <Button kind="secondary" busy={test.isPending} onClick={() => test.mutate()}>
            Проверить {draft !== null ? 'черновик' : 'текущий текст'}
          </Button>
          <ErrorText error={test.error} />
          {test.data ? (
            <div className="rounded-lg border border-border bg-surface p-3 text-sm">
              <div className="mb-2 text-xs text-muted">
                {test.data.model} · {(test.data.ms / 1000).toFixed(1)} с ·{' '}
                {test.data.finishReason ?? '—'}
              </div>
              <p className="whitespace-pre-wrap">{test.data.text || '(пустой ответ)'}</p>
            </div>
          ) : null}
        </div>
        <div className="border-t border-divider pt-3">
          <Table head={['Версия', 'Создана', 'Состояние', '']}>
            <tr>
              <td className="px-2 py-1.5">встроенный</td>
              <td className="px-2 py-1.5 text-muted">в коде</td>
              <td className="px-2 py-1.5">
                {!active ? <Badge tone="ok">используется</Badge> : null}
              </td>
              <td className="px-2 py-1.5 text-right">
                {active ? (
                  <Button
                    kind="secondary"
                    busy={activate.isPending}
                    onClick={() => activate.mutate(null)}
                  >
                    Вернуть встроенный
                  </Button>
                ) : null}
              </td>
            </tr>
            {d.versions.map((v) => (
              <tr key={v.id}>
                <td className="px-2 py-1.5">v{v.version}</td>
                <td className="px-2 py-1.5 text-muted">{dt(v.created_at)}</td>
                <td className="px-2 py-1.5">
                  {v.is_active ? <Badge tone="ok">используется</Badge> : null}
                </td>
                <td className="px-2 py-1.5 text-right">
                  <span className="inline-flex gap-2">
                    <Button kind="ghost" onClick={() => setDraft(v.content)}>
                      Открыть
                    </Button>
                    {!v.is_active ? (
                      <Button
                        kind="secondary"
                        busy={activate.isPending}
                        onClick={() => activate.mutate(v.version)}
                      >
                        Включить
                      </Button>
                    ) : null}
                  </span>
                </td>
              </tr>
            ))}
          </Table>
          <ErrorText error={activate.error} />
        </div>
      </div>
    </Card>
  );
}

function PromptsCard() {
  const q = useQuery({
    queryKey: ['prompts'],
    queryFn: () => get<{ items: PromptSummary[] }>('/admin/ai/prompts'),
  });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <Card title="Промпты">
        {q.isLoading ? <Loading /> : null}
        <ErrorText error={q.error} />
        {q.data ? (
          <Table head={['Промпт', 'Используется', 'Версий', '']}>
            {q.data.items.map((p) => (
              <tr key={p.key}>
                <td className="px-2 py-1.5">
                  {PROMPT_LABEL[p.key] ?? p.key}
                  <div className="font-mono text-xs text-muted">{p.key}</div>
                </td>
                <td className="px-2 py-1.5">
                  {p.activeVersion ? `v${p.activeVersion}` : 'встроенный'}
                </td>
                <td className="px-2 py-1.5 tabular-nums">{p.versions.length}</td>
                <td className="px-2 py-1.5 text-right">
                  <Button kind="secondary" onClick={() => setOpen(p.key)}>
                    Изменить
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        ) : null}
      </Card>
      {open ? <PromptEditor key={open} k={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

export function AiPage() {
  const q = useQuery({
    queryKey: ['ai-settings'],
    queryFn: () => get<AiSettings>('/admin/ai/settings'),
  });
  return (
    <>
      <h1 className="text-2xl font-bold">ИИ</h1>
      {q.isLoading ? <Loading /> : null}
      <ErrorText error={q.error} />
      {q.data ? (
        <>
          <KillSwitch s={q.data} />
          <Card title="Модели">
            {q.data.envOverrides.chat || q.data.envOverrides.vision ? (
              <p className="mb-2 text-xs text-warning">
                Переменные окружения сервера переопределяют модель: чат{' '}
                {q.data.envOverrides.chat ?? '—'}, фото {q.data.envOverrides.vision ?? '—'}.
              </p>
            ) : null}
            <p className="mb-2 text-xs text-muted">
              Цены в микродолларах за миллион токенов (1 000 000 = $1).
            </p>
            {Object.keys(TASKS).some((t) => {
              const m = q.data.models.find((x) => x.task === t);
              return !m || (m.input_price_micros === 0 && m.output_price_micros === 0);
            }) ? (
              <p className="mb-2 text-xs text-warning">
                Для части задач цены не заданы: их стоимость считается нулевой, и денежные бюджеты
                на них не действуют (лимиты по числу запросов работают). Укажи цены из прайса
                Google.
              </p>
            ) : null}
            <Table head={['Задача', 'Модель', 'Вход', 'Выход', 'Вкл.', '']}>
              {Object.keys(TASKS).map((t) => (
                <ModelRow
                  key={`${t}:${q.data.models.find((m) => m.task === t)?.updated_at ?? ''}`}
                  task={t}
                  cfg={q.data.models.find((m) => m.task === t)}
                  fallback={q.data.builtinModel}
                />
              ))}
            </Table>
          </Card>
          <LimitsCard
            key={JSON.stringify(q.data.limits) + q.data.globalDailyBudgetMicros}
            s={q.data}
          />
        </>
      ) : null}
      <UsageCard />
      <PromptsCard />
    </>
  );
}
