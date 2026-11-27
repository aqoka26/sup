// Встраивает SQL-миграции локальной базы (migrations/sqlite) в TypeScript-модуль,
// потому что Metro не умеет импортировать .sql. Тест migrations.test.ts проверяет актуальность.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, '../../../migrations/sqlite');
const out = join(here, '../src/core/db/migrations.generated.ts');

const files = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort();
const body = files
  .map(
    (f) =>
      `  { name: ${JSON.stringify(f)}, sql: ${JSON.stringify(readFileSync(join(dir, f), 'utf8'))} },`,
  )
  .join('\n');
writeFileSync(
  out,
  `// Сгенерировано scripts/generate-migrations.mjs из migrations/sqlite. Не редактировать вручную.\n` +
    `export const LOCAL_MIGRATIONS: readonly { name: string; sql: string }[] = [\n${body}\n];\n`,
);
console.log(`${files.length} migration(s) -> ${out}`);
