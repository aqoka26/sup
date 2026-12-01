import { createApp } from './app';
import type { Env } from './env';
import { sendWeeklyReports } from './services/push';

const app = createApp();

export default {
  fetch: app.fetch,
  /**
   * Cron раз в час (wrangler.jsonc → triggers): недельные отчёты по push в локальное время
   * пользователя; раз в сутки (03:xx UTC) — очистка просроченных служебных данных.
   */
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const now = new Date(controller.scheduledTime);
    await sendWeeklyReports(env, now.getTime());
    // Отметка для панели «Состояние системы».
    await env.DB.prepare(
      `INSERT INTO app_configurations (key, value_json, updated_at) VALUES ('system.last_cron', ?, ?)
       ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    )
      .bind(JSON.stringify({ at: now.toISOString(), cron: controller.cron }), now.toISOString())
      .run();
    if (now.getUTCHours() !== 3) return;
    const nowIso = now.toISOString();
    const windowCutoff = Math.floor(now.getTime() / 1000) - 86_400;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM idempotency_keys WHERE expires_at < ?').bind(nowIso),
      env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(windowCutoff),
      env.DB.prepare(
        'DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)',
      ).bind(nowIso, new Date(now.getTime() - 30 * 86_400_000).toISOString()),
      env.DB.prepare('DELETE FROM auth_tokens WHERE expires_at < ?').bind(nowIso),
      env.DB.prepare('DELETE FROM error_logs WHERE created_at < ?').bind(
        new Date(now.getTime() - 30 * 86_400_000).toISOString(),
      ),
    ]);
  },
} satisfies ExportedHandler<Env>;
