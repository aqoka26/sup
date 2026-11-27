import { LOCAL_MIGRATIONS } from './migrations.generated';
import type { SqlDatabase } from './types';

/**
 * Применяет недостающие миграции локальной базы. Номер применённой миграции хранится
 * в PRAGMA user_version; каждая миграция выполняется в своей транзакции.
 */
export async function migrateLocalDatabase(
  db: SqlDatabase,
  migrations: readonly { name: string; sql: string }[] = LOCAL_MIGRATIONS,
): Promise<{ from: number; to: number }> {
  const row = await db.first<{ user_version: number }>('PRAGMA user_version');
  const from = row?.user_version ?? 0;
  if (from > migrations.length) {
    // База создана более новой версией приложения: не трогаем данные.
    throw new Error(`LOCAL_SCHEMA_TOO_NEW:${from}`);
  }
  for (let i = from; i < migrations.length; i++) {
    const migration = migrations[i]!;
    await db.transaction(async (tx) => {
      await tx.exec(migration.sql);
      await tx.exec(`PRAGMA user_version = ${i + 1}`);
    });
  }
  return { from, to: migrations.length };
}
