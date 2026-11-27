import type { D1Migration } from 'cloudflare:test';
import type { Env } from '../src/env';

declare global {
  namespace Cloudflare {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- расширение глобального типа окружения
    interface Env extends EnvBindings {}
  }
  type EnvBindings = Env & { TEST_MIGRATIONS: D1Migration[] };
}
