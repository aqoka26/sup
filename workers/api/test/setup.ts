import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

// Applied once per test file; storage is isolated per test file by the pool.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
