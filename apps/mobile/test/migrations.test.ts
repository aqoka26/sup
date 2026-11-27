import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { migrateLocalDatabase } from '../src/core/db/migrate';
import { LOCAL_MIGRATIONS } from '../src/core/db/migrations.generated';
import { openNodeDatabase } from './node-db';

const dir = join(__dirname, '../../../migrations/sqlite');

describe('local migrations', () => {
  it('generated module matches migrations/sqlite (run scripts/generate-migrations.mjs)', () => {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    expect(LOCAL_MIGRATIONS.map((m) => m.name)).toEqual(files);
    for (const m of LOCAL_MIGRATIONS) expect(m.sql).toBe(readFileSync(join(dir, m.name), 'utf8'));
  });

  it('applies once and is idempotent', async () => {
    const db = openNodeDatabase();
    expect(await migrateLocalDatabase(db)).toEqual({ from: 0, to: LOCAL_MIGRATIONS.length });
    expect(await migrateLocalDatabase(db)).toEqual({
      from: LOCAL_MIGRATIONS.length,
      to: LOCAL_MIGRATIONS.length,
    });
    const tables = await db.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'outbox'",
    );
    expect(tables).toHaveLength(1);
  });

  it('refuses a database created by a newer app version', async () => {
    const db = openNodeDatabase();
    await db.exec('PRAGMA user_version = 99');
    await expect(migrateLocalDatabase(db)).rejects.toThrow('LOCAL_SCHEMA_TOO_NEW');
  });

  it('rolls back a failing migration entirely', async () => {
    const db = openNodeDatabase();
    await expect(
      migrateLocalDatabase(db, [
        { name: 'bad.sql', sql: 'CREATE TABLE a (x INT); SELECT * FROM nope;' },
      ]),
    ).rejects.toThrow();
    expect(await db.first('SELECT name FROM sqlite_master WHERE name = ?', ['a'])).toBeNull();
    expect(await db.first<{ user_version: number }>('PRAGMA user_version')).toEqual({
      user_version: 0,
    });
  });
});
