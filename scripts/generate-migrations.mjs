// Собирает migrations/sqlite/*.sql в apps/mobile/src/core/db/migrations.generated.ts.
// Запуск: node scripts/generate-migrations.mjs [--check]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const dir = 'migrations/sqlite';
const out = 'apps/mobile/src/core/db/migrations.generated.ts';
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort();
const body = files
  .map(
    (name) =>
      `  {\n    name: '${name}',\n    sql: ${JSON.stringify(readFileSync(`${dir}/${name}`, 'utf8'))},\n  },`,
  )
  .join('\n');
const text = `// Сгенерировано scripts/generate-migrations.mjs из migrations/sqlite. Не редактировать вручную.\nexport const LOCAL_MIGRATIONS: readonly { name: string; sql: string }[] = [\n${body}\n];\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(out, 'utf8') !== text) {
    console.error(`${out} устарел: запусти node scripts/generate-migrations.mjs`);
    process.exit(1);
  }
  console.log(`${out}: ${files.length} migrations — up to date`);
} else {
  writeFileSync(out, text);
  console.log(`${out}: ${files.length} migrations written`);
}
