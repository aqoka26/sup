// Applies migrations/d1 and migrations/sqlite to fresh in-memory SQLite databases
// (node:sqlite) with foreign keys enabled and runs integrity / FK checks.
// D1 is SQLite-based, so syntax errors and constraint mistakes surface here.
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let failed = false;

for (const dir of ['migrations/d1', 'migrations/sqlite']) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  const files = readdirSync(join(root, dir))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const f of files) {
    try {
      db.exec(readFileSync(join(root, dir, f), 'utf8'));
    } catch (err) {
      failed = true;
      console.error(`✗ ${dir}/${f}: ${err.message}`);
    }
  }
  const fk = db.prepare('PRAGMA foreign_key_check').all();
  const integrity = db.prepare('PRAGMA integrity_check').get();
  const tables = db
    .prepare(
      "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .get();
  if (fk.length) {
    failed = true;
    console.error(`✗ ${dir}: foreign key violations`, fk);
  }
  console.log(
    `${dir}: ${files.length} files, ${tables.n} tables, integrity=${integrity.integrity_check}`,
  );
  db.close();
}
process.exit(failed ? 1 : 0);
