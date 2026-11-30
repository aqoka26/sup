import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import type { Env } from '../src/env';
import { sendWeeklyReports, weeklyReportDue } from '../src/services/push';
import { call, change, guest, uuid } from './helpers';

const event = {
  kind: 'meal',
  title: 'Обед',
  localDate: '2026-12-01',
  localTime: '13:00',
  durationMin: 30,
  remindBeforeMin: 15,
  programDayId: null,
  notes: null,
  completedAt: null,
};

describe('planner sync', () => {
  it('syncs calendar events and validates time', async () => {
    const g = await guest();
    const id = uuid();
    const push = await call('/sync/push', {
      token: g.accessToken,
      body: { changes: [change('planned_events', id, event)] },
    });
    expect(push.json.results[0].status).toBe('applied');
    const pull = await call('/sync/pull?cursor=0', { token: g.accessToken });
    const rec = pull.json.records.find((r: { entity: string }) => r.entity === 'planned_events');
    expect(rec.data).toMatchObject({ kind: 'meal', localTime: '13:00', remindBeforeMin: 15 });
    const bad = await call('/sync/push', {
      token: g.accessToken,
      body: { changes: [change('planned_events', uuid(), { ...event, localTime: '25:00' })] },
    });
    expect(bad.json.results[0].status).not.toBe('applied');
  });
});

const register = (token: string, accessToken: string, over: Record<string, unknown> = {}) =>
  call('/notifications/push-token', {
    method: 'PUT',
    token: accessToken,
    body: {
      token,
      platform: 'android',
      timezone: 'Europe/Moscow',
      enabled: { weekly_report: true, water: false },
      quietHours: { start: '22:00', end: '08:00' },
      weeklyReport: { weekday: 7, time: '19:00' },
      ...over,
    },
  });

describe('push notifications', () => {
  it('weekly report is due once, on the right local day and hour', () => {
    const s = { weekday: 7 as const, time: '19:00' };
    // Воскресенье 2026-12-06 19:17 по Москве = 16:17 UTC.
    const t = Date.parse('2026-12-06T16:17:00Z');
    expect(weeklyReportDue(t, 'Europe/Moscow', s, null, null)).toBe(true);
    expect(weeklyReportDue(t, 'Asia/Tokyo', s, null, null)).toBe(false);
    expect(weeklyReportDue(t, 'Europe/Moscow', s, '2026-12-06T16:17:00Z', null)).toBe(false);
    expect(weeklyReportDue(t, 'Europe/Moscow', s, '2026-11-29T16:17:00Z', null)).toBe(true);
    expect(weeklyReportDue(t, 'Europe/Moscow', s, null, { start: '18:00', end: '08:00' })).toBe(
      false,
    );
  });

  it('registers a token, sends the report via Expo push and revokes dead tokens', async () => {
    const a = await guest();
    const b = await guest();
    const tokA = `ExponentPushToken[${uuid().slice(0, 22)}]`;
    const tokB = `ExponentPushToken[${uuid().slice(0, 22)}]`;
    expect((await register(tokA, a.accessToken)).status).toBe(200);
    expect(
      (await register(tokB, b.accessToken, { enabled: { weekly_report: false } })).status,
    ).toBe(200);
    expect((await register('not-a-token', a.accessToken)).status).toBe(400);
    expect((await register(tokA, a.accessToken, { timezone: 'Mars/Base' })).status).toBe(400);

    const sentBodies: unknown[] = [];
    const fakeFetch = (_url: string, init: RequestInit) => {
      const msgs = JSON.parse(String(init.body)) as { to: string; body: string }[];
      sentBodies.push(...msgs);
      return Promise.resolve(
        new Response(JSON.stringify({ data: msgs.map(() => ({ status: 'ok' })) }), {
          status: 200,
        }),
      );
    };
    const t = Date.parse('2026-12-06T16:17:00Z');
    const n = await sendWeeklyReports(env as unknown as Env, t, fakeFetch);
    expect(n).toBeGreaterThanOrEqual(1);
    const mine = sentBodies.filter((m) => (m as { to: string }).to === tokA);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: 'Итоги недели', body: 'Посмотри, как прошла неделя' });
    expect(sentBodies.some((m) => (m as { to: string }).to === tokB)).toBe(false);
    // Повторный запуск в тот же час ничего не отправляет.
    sentBodies.length = 0;
    await sendWeeklyReports(env as unknown as Env, t + 60_000, fakeFetch);
    expect(sentBodies.some((m) => (m as { to: string }).to === tokA)).toBe(false);

    // Через неделю токен оказался недействителен — помечается отозванным.
    const dead = (_url: string, init: RequestInit) => {
      const msgs = JSON.parse(String(init.body)) as unknown[];
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: msgs.map(() => ({ status: 'error', details: { error: 'DeviceNotRegistered' } })),
          }),
        ),
      );
    };
    await sendWeeklyReports(env as unknown as Env, t + 7 * 86_400_000, dead);
    const row = await env.DB.prepare('SELECT revoked_at FROM push_tokens WHERE token = ?')
      .bind(tokA)
      .first<{ revoked_at: string | null }>();
    expect(row?.revoked_at).not.toBeNull();

    const del = await call('/notifications/push-token', {
      method: 'DELETE',
      token: b.accessToken,
      body: { token: tokB },
    });
    expect(del.status).toBe(204);
  });
});
