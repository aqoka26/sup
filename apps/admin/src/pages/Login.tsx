import { useState } from 'react';
import { Button, ErrorText, Input } from '../components/ui';
import { login } from '../lib/api';

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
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
          <p className="text-sm text-muted">Панель управления</p>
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
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <ErrorText error={error} />
        <Button type="submit" busy={busy} className="w-full">
          Войти
        </Button>
        <p className="text-xs text-muted">
          После входа потребуется код из приложения-аутентификатора.
        </p>
      </form>
    </div>
  );
}
