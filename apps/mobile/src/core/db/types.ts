/**
 * Минимальный асинхронный интерфейс SQLite. В приложении реализуется поверх expo-sqlite,
 * в тестах — поверх node:sqlite, поэтому логика синхронизации проверяется на настоящей SQLite.
 */
export type SqlValue = string | number | null;

export interface SqlExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>;
  all<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  first<T>(sql: string, params?: readonly SqlValue[]): Promise<T | null>;
}

export interface SqlDatabase extends SqlExecutor {
  /** Эксклюзивная транзакция: все записи внутри `fn` применяются целиком или не применяются. */
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
