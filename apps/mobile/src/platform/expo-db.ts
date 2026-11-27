import * as SQLite from 'expo-sqlite';
import type { SqlDatabase, SqlExecutor, SqlValue } from '../core/db/types';

function executor(db: SQLite.SQLiteDatabase): SqlExecutor {
  return {
    exec: (sql) => db.execAsync(sql),
    run: async (sql, params = []) => {
      const r = await db.runAsync(sql, params as SqlValue[]);
      return { changes: r.changes };
    },
    all: <T>(sql: string, params: readonly SqlValue[] = []) =>
      db.getAllAsync<T>(sql, params as SqlValue[]),
    first: <T>(sql: string, params: readonly SqlValue[] = []) =>
      db.getFirstAsync<T>(sql, params as SqlValue[]),
  };
}

/** Отдельный файл базы на каждый аккаунт: данные разных пользователей не смешиваются. */
export function databaseNameFor(userId: string): string {
  return `volt_${userId.replace(/[^a-zA-Z0-9-]/g, '')}.db`;
}

export async function openExpoDatabase(name: string): Promise<SqlDatabase> {
  const db = await SQLite.openDatabaseAsync(name);
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  return {
    ...executor(db),
    transaction: async <T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> => {
      let result: T | undefined;
      await db.withExclusiveTransactionAsync(async (txn) => {
        result = await fn(executor(txn));
      });
      return result as T;
    },
    close: () => db.closeAsync(),
  };
}

export async function deleteExpoDatabase(name: string): Promise<void> {
  await SQLite.deleteDatabaseAsync(name);
}
