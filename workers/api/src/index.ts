import { createApp } from './app';
import type { Env } from './env';

const app = createApp();

export default {
  fetch: app.fetch,
  /** Cron: очистка просроченных служебных данных (настраивается в wrangler.jsonc → triggers). */
  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const now = new Date();
    const nowIso = now.toISOString();
    const windowCutoff = Math.floor(now.getTime() / 1000) - 86_400;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM idempotency_keys WHERE expires_at < ?').bind(nowIso),
      env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(windowCutoff),
      env.DB.prepare(
        'DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)',
      ).bind(nowIso, new Date(now.getTime() - 30 * 86_400_000).toISOString()),
      env.DB.prepare('DELETE FROM auth_tokens WHERE expires_at < ?').bind(nowIso),
    ]);
  },
} satisfies ExportedHandler<Env>;
