import { describe, expect, it } from 'vitest';
import { env, exports as exports_ } from 'cloudflare:workers';
import { call, change, guest, uuid } from './helpers';

const jpeg = (size = 64) => {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};

async function upload(
  token: string,
  id: string,
  body: Uint8Array,
  query = 'pose=front&localDate=2026-11-20&takenAt=2026-11-20T08:00:00.000Z&weightKg=80.5',
  type = 'image/jpeg',
) {
  const res = await (exports_ as unknown as { default: Fetcher }).default.fetch(
    new Request(`https://api.test/api/v1/media/body-photos/${id}?${query}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': type,
        'CF-Connecting-IP': '203.0.113.9',
      },
      body,
    }),
  );
  return {
    status: res.status,
    json: (await res.json().catch(() => null)) as Record<string, unknown> | null,
  };
}

async function download(token: string, id: string) {
  const res = await (exports_ as unknown as { default: Fetcher }).default.fetch(
    new Request(`https://api.test/api/v1/media/body-photos/${id}/file`, {
      headers: { Authorization: `Bearer ${token}`, 'CF-Connecting-IP': '203.0.113.10' },
    }),
  );
  return {
    status: res.status,
    bytes: new Uint8Array(await res.arrayBuffer()),
    type: res.headers.get('Content-Type'),
  };
}

describe('body photos cloud copy (opt-in)', () => {
  it('uploads, lists, downloads and deletes a photo; other users cannot access it', async () => {
    const a = await guest();
    const b = await guest();
    const id = uuid();
    const up = await upload(a.accessToken, id, jpeg(128));
    expect(up.status).toBe(200);
    expect(up.json?.photo).toMatchObject({
      id,
      pose: 'front',
      localDate: '2026-11-20',
      weightKg: 80.5,
      sizeBytes: 128,
    });

    const list = await call('/media/body-photos', { token: a.accessToken });
    expect(list.json.photos.map((p: { id: string }) => p.id)).toEqual([id]);
    expect((await call('/media/body-photos', { token: b.accessToken })).json.photos).toEqual([]);

    const file = await download(a.accessToken, id);
    expect(file.status).toBe(200);
    expect(file.type).toBe('image/jpeg');
    expect(file.bytes.byteLength).toBe(128);
    expect((await download(b.accessToken, id)).status).toBe(404);
    // Чужой пользователь не может перезаписать фото с тем же id.
    expect((await upload(b.accessToken, id, jpeg())).status).toBe(404);

    const media = await env.DB.prepare(
      "SELECT count(*) AS n FROM media_files WHERE owner_id = ? AND purpose = 'body_photo' AND status = 'ready'",
    )
      .bind(a.user.id)
      .first<{ n: number }>();
    expect(media?.n).toBe(1);

    expect(
      (await call(`/media/body-photos/${id}`, { method: 'DELETE', token: a.accessToken })).status,
    ).toBe(204);
    expect((await download(a.accessToken, id)).status).toBe(404);
    expect((await call('/media/body-photos', { token: a.accessToken })).json.photos).toEqual([]);
    // Повторная загрузка после удаления снова работает (тот же ключ хранилища).
    expect((await upload(a.accessToken, id, jpeg())).status).toBe(200);
    const all = await call('/media/body-photos', { method: 'DELETE', token: a.accessToken });
    expect(all.json).toEqual({ deleted: 1 });
  });

  it('rejects non-JPEG bodies, wrong content type and bad metadata', async () => {
    const a = await guest();
    expect((await upload(a.accessToken, uuid(), new Uint8Array([1, 2, 3, 4]))).status).toBe(400);
    expect((await upload(a.accessToken, uuid(), jpeg(), undefined, 'image/png')).status).toBe(400);
    expect(
      (
        await upload(
          a.accessToken,
          uuid(),
          jpeg(),
          'pose=top&localDate=2026-11-20&takenAt=2026-11-20T08:00:00.000Z',
        )
      ).status,
    ).toBe(400);
    expect((await upload(a.accessToken, 'not-a-uuid', jpeg())).status).toBe(404);
  });
});

describe('recovery and supplements sync', () => {
  it('syncs sleep, steps, resting heart rate, sources and supplement entries', async () => {
    const g = await guest();
    const rec = uuid();
    const sup = uuid();
    const push = await call('/sync/push', {
      token: g.accessToken,
      body: {
        changes: [
          change('recovery_entries', rec, {
            localDate: '2026-11-20',
            sleepQuality: 4,
            fatigue: 2,
            stress: null,
            soreness: null,
            readiness: null,
            notes: null,
            sleepMinutes: 450,
            steps: 9120,
            restingHeartRate: 58,
            dataSources: ['manual', 'health_connect:com.google.android.apps.fitness'],
          }),
          change('supplement_entries', sup, {
            name: 'Креатин',
            dosage: '5 г',
            takenAt: '2026-11-20T09:00:00.000Z',
            localDate: '2026-11-20',
          }),
        ],
      },
    });
    expect(push.status).toBe(200);
    expect(push.json.results.map((r: { status: string }) => r.status)).toEqual([
      'applied',
      'applied',
    ]);
    const pull = await call('/sync/pull?cursor=0', { token: g.accessToken });
    const byEntity = Object.fromEntries(
      pull.json.records.map((r: { entity: string; data: unknown }) => [r.entity, r.data]),
    );
    expect(byEntity.recovery_entries).toMatchObject({
      sleepMinutes: 450,
      steps: 9120,
      restingHeartRate: 58,
    });
    expect(byEntity.recovery_entries.dataSources).toHaveLength(2);
    expect(byEntity.supplement_entries).toMatchObject({ name: 'Креатин', dosage: '5 г' });
  });

  it('rejects impossible sleep duration', async () => {
    const g = await guest();
    const push = await call('/sync/push', {
      token: g.accessToken,
      body: {
        changes: [
          change('recovery_entries', uuid(), {
            localDate: '2026-11-20',
            sleepQuality: null,
            fatigue: null,
            stress: null,
            soreness: null,
            readiness: null,
            notes: null,
            sleepMinutes: 2000,
          }),
        ],
      },
    });
    expect(push.json.results[0].status).toBe('rejected');
  });
});
