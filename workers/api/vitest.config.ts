import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig(async () => {
  const migrations = await readD1Migrations(
    fileURLToPath(new URL('../../migrations/d1', import.meta.url)),
  );
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            // Test-only secret; real secrets are set with `wrangler secret put`.
            AUTH_SECRET: 'test-only-secret-0123456789abcdef0123456789abcdef',
            GOOGLE_CLIENT_IDS: 'test-client-id.apps.googleusercontent.com',
            APP_ENV: 'test',
            // Ненастоящий ключ: запросы к Gemini в тестах перехватываются подменой fetch.
            GEMINI_API_KEY: 'test-gemini-key',
          },
        },
      }),
    ],
    test: {
      setupFiles: ['./test/setup.ts'],
    },
  };
});
