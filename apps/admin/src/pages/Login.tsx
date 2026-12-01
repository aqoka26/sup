import { useState } from 'react';
import { Button, ErrorText, Input } from '../components/ui';
import { login } from '../lib/api';

export function LoginPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const register = mode === 'register';

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password, register);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <form
        onSubmit={submit}
        className="w-full max-w-sm space-y-4 rounded-xl border border-border bg-card p-6"
      >
        <div>
          <div className="text-xl font-bold">
            VOLT <span className="text-primary">FIT</span> AI
          </div>
          <p className="text-sm text-muted">{register ? 'Новый аккаунт' : 'Панель управления'}</p>
        </div>
        <Input
          label="Email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Input
          label="Пароль"
          type="password"
          autoComplete={register ? 'new-password' : 'current-password'}
          minLength={register ? 10 : undefined}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <ErrorText error={error} />
        <Button type="submit" busy={busy} className="w-full">
          {register ? 'Создать аккаунт' : 'Войти'}
        </Button>
        <p className="text-xs text-muted">
          {register
            ? 'Это обычный аккаунт VOLT FIT AI. Доступ к панели появится, когда владелец выдаст роль.'
            : 'После входа потребуется код из приложения-аутентификатора.'}
        </p>
        <button
          type="button"
          className="text-xs text-muted underline hover:text-white"
          onClick={() => {
            setError(null);
            setMode(register ? 'login' : 'register');
          }}
        >
          {register ? 'Уже есть аккаунт — войти' : 'Нет аккаунта — создать'}
        </button>
      </form>
    </div>
  );
}
