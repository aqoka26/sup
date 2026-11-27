import type { SyncChange, SyncChangeResult, SyncPullRecord } from '@volt/types';
import type { ApiClient } from '../api/client';
import type { SyncTransport } from './engine';

export function apiSyncTransport(api: ApiClient): SyncTransport {
  return {
    push: (changes: SyncChange[]) =>
      api.post<{ results: SyncChangeResult[] }>('/sync/push', { changes }),
    pull: (cursor: number, limit: number) =>
      api.get<{ records: SyncPullRecord[]; nextCursor: number; hasMore: boolean }>('/sync/pull', {
        query: { cursor, limit },
      }),
  };
}
