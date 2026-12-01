import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { NavLink, Navigate, Route, Routes } from 'react-router';
import { Button, ErrorText, Loading } from './components/ui';
import { ApiError, get, isSignedIn, logout, onAuthChange } from './lib/api';
import type { AdminMe } from './lib/types';
import { AiPage } from './pages/Ai';
import { AuditPage } from './pages/Audit';
import { DashboardPage } from './pages/Dashboard';
import { ExerciseEditPage, ExercisesPage } from './pages/Exercises';
import { FeedbackPage } from './pages/Feedback';
import { FlagsPage } from './pages/Flags';
import { HealthPage } from './pages/Health';
import { LoginPage } from './pages/Login';
import { MfaPage } from './pages/Mfa';
import { ProductsPage } from './pages/Products';
import { UserPage, UsersPage } from './pages/Users';

const NAV: { to: string; label: string; min: 1 | 2 | 3 }[] = [
  { to: '/', label: 'Сводка', min: 1 },
  { to: '/users', label: 'Пользователи', min: 2 },
  { to: '/exercises', label: 'Упражнения', min: 1 },
  { to: '/nutrition', label: 'Питание', min: 1 },
  { to: '/ai', label: 'ИИ', min: 2 },
  { to: '/flags', label: 'Флаги функций', min: 1 },
  { to: '/feedback', label: 'Обратная связь', min: 1 },
  { to: '/health', label: 'Состояние системы', min: 1 },
  { to: '/audit', label: 'Журнал действий', min: 2 },
];
const LEVEL = { none: 0, moderator: 1, admin: 2, owner: 3 } as const;
const LEVEL_LABEL = { none: '', moderator: 'модератор', admin: 'администратор', owner: 'владелец' };

export function App() {
  const signedIn = useSyncExternalStore(onAuthChange, isSignedIn);
  const qc = useQueryClient();
  useEffect(() => {
    if (!signedIn) qc.clear();
  }, [signedIn, qc]);
  if (!signedIn) return <LoginPage />;
  return <Gate />;
}

function Gate() {
  const me = useQuery({ queryKey: ['me'], queryFn: () => get<AdminMe>('/admin/me') });
  if (me.isLoading)
    return (
      <Center>
        <Loading />
      </Center>
    );
  if (me.error) {
    const forbidden = me.error instanceof ApiError && me.error.status === 403;
    return (
      <Center>
        <div className="max-w-sm space-y-4 text-center">
          {forbidden ? (
            <p>У этого аккаунта нет доступа к панели. Доступ выдаёт владелец.</p>
          ) : (
            <ErrorText error={me.error} />
          )}
          <Button kind="secondary" onClick={() => void logout()}>
            Выйти
          </Button>
        </div>
      </Center>
    );
  }
  const m = me.data!;
  if (!m.mfaVerified) return <MfaPage me={m} />;
  return <Shell me={m} />;
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-screen items-center justify-center p-6">{children}</div>;
}

function Shell({ me }: { me: AdminMe }) {
  const level = LEVEL[me.level];
  const [open, setOpen] = useState(false);
  return (
    <div className="min-h-screen md:flex">
      <aside
        className={`${open ? 'block' : 'hidden'} border-b border-border bg-card md:block md:min-h-screen md:w-60 md:border-r md:border-b-0`}
      >
        <div className="p-4">
          <div className="text-lg font-bold">
            VOLT <span className="text-primary">FIT</span> AI
          </div>
          <div className="text-xs text-muted">
            {me.email} · {LEVEL_LABEL[me.level]}
          </div>
        </div>
        <nav className="flex flex-col gap-1 px-2 pb-4" aria-label="Разделы">
          {NAV.filter((n) => level >= n.min).map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === '/'}
              onClick={() => setOpen(false)}
              className={({ isActive }) =>
                `rounded-lg px-3 py-2 text-sm ${isActive ? 'bg-primary/15 text-primary' : 'text-muted hover:bg-surface hover:text-white'}`
              }
            >
              {n.label}
            </NavLink>
          ))}
          <button
            type="button"
            onClick={() => void logout()}
            className="mt-4 rounded-lg px-3 py-2 text-left text-sm text-muted hover:text-white"
          >
            Выйти
          </button>
        </nav>
      </aside>
      <div className="flex-1">
        <header className="flex items-center justify-between border-b border-border px-4 py-3 md:hidden">
          <span className="font-bold">VOLT FIT AI</span>
          <Button kind="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            Меню
          </Button>
        </header>
        <main className="mx-auto max-w-6xl space-y-4 p-4 md:p-6">
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            {level >= 2 ? <Route path="/users" element={<UsersPage />} /> : null}
            {level >= 2 ? <Route path="/users/:id" element={<UserPage me={me} />} /> : null}
            <Route path="/exercises" element={<ExercisesPage />} />
            <Route path="/exercises/:id" element={<ExerciseEditPage />} />
            <Route path="/nutrition" element={<ProductsPage />} />
            {level >= 2 ? <Route path="/ai" element={<AiPage />} /> : null}
            <Route path="/flags" element={<FlagsPage canEdit={level >= 2} />} />
            <Route path="/feedback" element={<FeedbackPage />} />
            <Route path="/health" element={<HealthPage />} />
            {level >= 2 ? <Route path="/audit" element={<AuditPage />} /> : null}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
