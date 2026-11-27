import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SqlDatabase, SqlExecutor, SqlValue } from '../src/core/db/types';

/** SqlDatabase поверх node:sqlite — та же SQLite, что и в expo-sqlite, для тестов. */
export function openNodeDatabase(path = ':memory:'): SqlDatabase {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON');
  const params = (p?: readonly SqlValue[]) => (p ?? []) as SQLInputValue[];
  const exec: SqlExecutor = {
    exec: async (sql) => {
      db.exec(sql);
    },
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...params(p)).changes) }),
    all: async <T>(sql: string, p?: readonly SqlValue[]) =>
      db.prepare(sql).all(...params(p)) as T[],
    first: async <T>(sql: string, p?: readonly SqlValue[]) =>
      (db.prepare(sql).get(...params(p)) as T | undefined) ?? null,
  };
  let queue: Promise<unknown> = Promise.resolve();
  return {
    ...exec,
    transaction: <T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> => {
      // Транзакции выполняются по очереди, как withExclusiveTransactionAsync в expo-sqlite.
      const run = queue.then(async () => {
        db.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(exec);
          db.exec('COMMIT');
          return result;
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
      });
      queue = run.catch(() => undefined);
      return run;
    },
    close: async () => db.close(),
  };
}
