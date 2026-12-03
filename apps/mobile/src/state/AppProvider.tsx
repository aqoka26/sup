import { LEGAL_VERSION } from '@volt/validation';
import { toLocalDate } from '@volt/calculations';
import * as Crypto from 'expo-crypto';
import { fetch as expoFetch } from 'expo/fetch';
import * as Network from 'expo-network';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, Platform } from 'react-native';
import { getProfile } from '../core/data/queries';
import { autoSyncHealth } from '../core/progress/health-connect-native';
import { ApiClient, describeError } from '../core/api/client';
import { SessionManager, type SessionUser } from '../core/auth/session';
import type { ActionContext } from '../core/data/actions';
import { migrateLocalDatabase } from '../core/db/migrate';
import type { SqlDatabase } from '../core/db/types';
import { SyncEngine, type SyncStatus } from '../core/sync/engine';
import { LocalStore } from '../core/sync/store';
import { apiSyncTransport } from '../core/sync/transport';
import { refreshNutritionCatalog } from '../core/nutrition/catalog';
import { expoPhotoFiles } from '../core/progress/photo-files';
import {
  expoPushToken,
  nativeScheduler,
  notificationPermission,
} from '../core/engagement/notifications-native';
import { refreshEngagement } from '../core/engagement/refresh';
import { syncPhotos } from '../core/progress/photos';
import { updateWidgets } from '../widget/update';
import { refreshCatalog } from '../core/training/catalog';
import { refreshUserPrograms } from '../core/ai/plans';
import { API_MIRRORS, API_URL, deviceTimeZone } from '../platform/config';
import { databaseNameFor, deleteExpoDatabase, openExpoDatabase } from '../platform/expo-db';
import { secureStore } from '../platform/secure-store';

export type Phase =
  | { kind: 'booting' }
  | { kind: 'signed_out' }
  | { kind: 'opening' }
  /** Профиль ещё ни разу не загружен с сервера, а сети нет — без него онбординг невозможен. */
  | { kind: 'needs_network'; message: string }
  | { kind: 'ready' };

interface Account {
  user: SessionUser;
  db: SqlDatabase;
  store: LocalStore;
  engine: SyncEngine;
  actions: ActionContext;
  /** Клиент API с токенами текущей сессии (поиск по штрихкоду, облачный поиск продуктов). */
  api: ApiClient;
}

interface AppContextValue {
  phase: Phase;
  account: Account | null;
  syncStatus: SyncStatus | null;
  syncing: boolean;
  syncNow(): Promise<void>;
  retryOpen(): Promise<void>;
  signInGuest(): Promise<void>;
  registerWithEmail(input: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<void>;
  loginWithEmail(input: { email: string; password: string }): Promise<void>;
  signOut(): Promise<void>;
  /** Безвозвратное удаление аккаунта на сервере и локальной базы на устройстве. */
  deleteAccount(): Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

const newId = () => Crypto.randomUUID();
const SYNC_DEBOUNCE_MS = 1500;
const SYNC_INTERVAL_MS = 5 * 60_000;

const api = new ApiClient({
  baseUrl: API_URL,
  mirrors: API_MIRRORS,
  // Потоковые ответы ИИ-тренера: expo/fetch отдаёт тело по частям (ReadableStream).
  streamFetch: expoFetch as unknown as typeof fetch,
});
const session = new SessionManager(api, secureStore, {
  platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'web' ? 'web' : 'android',
  deviceName: `${Platform.OS} ${String(Platform.Version)}`,
  // Вход возможен только после экрана приветствия, где показаны условия и политика.
  acceptedTerms: LEGAL_VERSION,
});

export function AppProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'booting' });
  const [account, setAccount] = useState<Account | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const accountRef = useRef<Account | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshStatus = useCallback(async (acc: Account) => {
    setSyncStatus(await acc.engine.status());
  }, []);

  const runSync = useCallback(
    async (acc: Account) => {
      setSyncing(true);
      try {
        // Health Connect: шаги, сон, пульс, вес, вода и еда подтягиваются сами (не чаще раза
        // в 15 минут) и уходят на сервер в этой же синхронизации.
        const profile = await getProfile(acc.db);
        const hc = await autoSyncHealth(acc.actions, profile?.id ?? null);
        if (hc) acc.store.bus.emit('sync');
      } catch {
        // Повторим при следующей синхронизации.
      }
      try {
        await acc.engine.sync();
      } catch {
        // Ошибка сохранена в sync_state и видна в индикаторе; данные остаются в outbox.
      }
      try {
        // Каталоги тренировок и питания: условные запросы, при неизменной версии сервер отвечает 304.
        const [training, nutrition] = await Promise.all([
          refreshCatalog(acc.db, api),
          refreshNutritionCatalog(acc.db, api),
        ]);
        // Свои программы (в том числе от ИИ) — только у зарегистрированных пользователей.
        const mine = acc.user.isGuest ? false : await refreshUserPrograms(acc.api, acc.db);
        if (training || nutrition || mine) acc.store.bus.emit('sync');
      } catch {
        // Без сети работает ранее сохранённый каталог.
      }
      try {
        // Фото прогресса — только если пользователь включил облачную копию (иначе запросов нет).
        const photos = await syncPhotos(acc.db, expoPhotoFiles, api);
        if (photos.discovered || photos.uploaded) acc.store.bus.emit('sync');
      } catch {
        // Фото останутся в очереди и загрузятся при следующей синхронизации.
      }
      try {
        // Достижения, локальные напоминания на неделю вперёд, push для недельного отчёта.
        const granted = Platform.OS !== 'web' && (await notificationPermission()) === 'granted';
        const r = await refreshEngagement({
          db: acc.db,
          api: acc.api,
          timeZone: acc.actions.timeZone,
          now: new Date(),
          scheduler: granted ? nativeScheduler : null,
          pushToken: expoPushToken,
        });
        if (r.newAchievements.length) acc.store.bus.emit('sync');
      } catch {
        // Напоминания пересчитаются при следующем открытии.
      }
      try {
        const tz = acc.actions.timeZone;
        await updateWidgets(acc.db, toLocalDate(new Date(), tz), tz);
      } catch {
        // Виджет обновится при следующей синхронизации.
      } finally {
        setSyncing(false);
        await refreshStatus(acc);
      }
    },
    [refreshStatus],
  );

  const closeAccount = useCallback(async () => {
    const acc = accountRef.current;
    accountRef.current = null;
    setAccount(null);
    setSyncStatus(null);
    // Виджет не должен показывать данные вышедшего пользователя.
    await updateWidgets(null, '', 'UTC').catch(() => undefined);
    if (acc) await acc.db.close();
  }, []);

  const openAccount = useCallback(
    async (user: SessionUser) => {
      if (accountRef.current?.user.id === user.id) {
        const acc = { ...accountRef.current, user };
        accountRef.current = acc;
        setAccount(acc);
        return;
      }
      await closeAccount();
      setPhase({ kind: 'opening' });
      const db = await openExpoDatabase(databaseNameFor(user.id));
      await migrateLocalDatabase(db);
      const store = new LocalStore({ db, newId });
      const engine = new SyncEngine({
        db,
        newId,
        bus: store.bus,
        transport: apiSyncTransport(api),
      });
      const acc: Account = {
        user,
        db,
        store,
        engine,
        actions: { store, newId, now: () => new Date(), timeZone: deviceTimeZone() },
        api,
      };
      accountRef.current = acc;
      setAccount(acc);
      await runSync(acc);
      const profile = await db.first<{ id: string }>('SELECT id FROM profile LIMIT 1');
      if (!profile) {
        const status = await engine.status();
        setPhase({
          kind: 'needs_network',
          message: status.lastError
            ? 'Не удалось загрузить профиль. Проверь интернет и попробуй ещё раз.'
            : 'Профиль ещё не создан на сервере. Попробуй ещё раз.',
        });
        return;
      }
      setPhase({ kind: 'ready' });
    },
    [closeAccount, runSync],
  );

  // Запуск: восстановить сессию и открыть базу аккаунта.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const s = await session.load();
      if (cancelled) return;
      if (s) await openAccount(s.user);
      else setPhase({ kind: 'signed_out' });
    })();
    const unsubscribe = session.subscribe((s) => {
      if (!s) {
        void closeAccount().then(() => setPhase({ kind: 'signed_out' }));
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [openAccount, closeAccount]);

  // Синхронизация: после локальных изменений (с задержкой), при возврате в приложение,
  // при появлении сети и периодически.
  useEffect(() => {
    if (!account || phase.kind !== 'ready') return;
    const schedule = () => {
      if (debounce.current) clearTimeout(debounce.current);
      debounce.current = setTimeout(() => void runSync(account), SYNC_DEBOUNCE_MS);
    };
    const offBus = account.store.bus.subscribe((source) => {
      void refreshStatus(account);
      if (source === 'local') schedule();
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') void runSync(account);
    });
    const net = Network.addNetworkStateListener((state) => {
      if (state.isInternetReachable) void runSync(account);
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void runSync(account);
    }, SYNC_INTERVAL_MS);
    void refreshStatus(account);
    return () => {
      offBus();
      appState.remove();
      net.remove();
      clearInterval(timer);
      if (debounce.current) clearTimeout(debounce.current);
    };
  }, [account, phase.kind, runSync, refreshStatus]);

  const value = useMemo<AppContextValue>(
    () => ({
      phase,
      account,
      syncStatus,
      syncing,
      syncNow: async () => {
        if (accountRef.current) await runSync(accountRef.current);
      },
      retryOpen: async () => {
        const s = session.current;
        if (!s) return setPhase({ kind: 'signed_out' });
        await closeAccount();
        await openAccount(s.user);
      },
      signInGuest: async () => {
        const s = await session.signInGuest();
        await openAccount(s.user);
      },
      registerWithEmail: async (input) => {
        const s = await session.registerWithEmail(input);
        await openAccount(s.user);
      },
      loginWithEmail: async (input) => {
        const s = await session.loginWithEmail(input);
        await openAccount(s.user);
      },
      signOut: async () => {
        // Неотправленные изменения пытаемся отправить до выхода.
        const acc = accountRef.current;
        if (acc) await runSync(acc);
        await session.signOut();
      },
      deleteAccount: async () => {
        const acc = accountRef.current;
        await api.post<{ deleted: boolean }>('/account/delete', { confirm: 'DELETE' });
        await closeAccount();
        if (acc) await deleteExpoDatabase(databaseNameFor(acc.user.id));
        await session.clear();
      },
    }),
    [phase, account, syncStatus, syncing, runSync, openAccount, closeAccount],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

/** Аккаунт гарантированно открыт (экраны внутри вкладок и онбординга). */
export function useAccount(): Account {
  const { account } = useApp();
  if (!account) throw new Error('Account is not open');
  return account;
}

/**
 * Данные из локальной базы, которые перечитываются после любого изменения
 * (запись пользователя или синхронизация).
 */
export function useLiveQuery<T>(
  query: (db: SqlDatabase) => Promise<T>,
  deps: readonly unknown[],
): { data: T | undefined; error: string | null } {
  const { account } = useApp();
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(query, deps);
  useEffect(() => {
    if (!account) return;
    let active = true;
    const load = () => {
      run(account.db)
        .then((d) => {
          if (active) {
            setData(d);
            setError(null);
          }
        })
        .catch((e: unknown) => {
          if (active) setError(describeError(e));
        });
    };
    load();
    const off = account.store.bus.subscribe(load);
    return () => {
      active = false;
      off();
    };
  }, [account, run]);
  return { data, error };
}
