import { useMutation, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Button, ErrorText, Input } from '../components/ui';
import { api, logout } from '../lib/api';
import type { AdminMe } from '../lib/types';

/** Включение и проверка двухфакторной защиты (TOTP). Без неё разделы панели закрыты. */
export function MfaPage({ me }: { me: AdminMe }) {
  const qc = useQueryClient();
  const [code, setCode] = useState('');
  const [qr, setQr] = useState<string | null>(null);

  const setup = useMutation({
    mutationFn: () => api<{ secret: string; otpauthUri: string }>('POST', '/admin/mfa/setup', {}),
  });
  const confirm = useMutation({
    mutationFn: () =>
      api('POST', me.mfaEnabled ? '/admin/mfa/verify' : '/admin/mfa/enable', { code }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['me'] }),
    onError: () => setCode(''),
  });

  const uri = setup.data?.otpauthUri;
  useEffect(() => {
    if (!uri) return;
    let alive = true;
    void QRCode.toDataURL(uri, { margin: 1, width: 220 }).then((url) => {
      if (alive) setQr(url);
    });
    return () => {
      alive = false;
    };
  }, [uri]);

  const needSetup = !me.mfaEnabled;
  const ready = !needSetup || !!setup.data;

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-4 rounded-xl border border-border bg-card p-6">
        <h1 className="text-lg font-bold">Двухфакторная защита</h1>
        {needSetup ? (
          <>
            <p className="text-sm text-muted">
              Для работы с панелью нужен второй фактор. Установи приложение-аутентификатор (Google
              Authenticator, Aegis, 1Password и т. п.), отсканируй код и введи шесть цифр.
            </p>
            {!setup.data ? (
              <Button onClick={() => setup.mutate()} busy={setup.isPending} className="w-full">
                Показать QR-код
              </Button>
            ) : (
              <div className="space-y-3">
                {qr ? (
                  <img
                    src={qr}
                    alt="QR-код для приложения-аутентификатора"
                    className="mx-auto rounded-lg bg-white p-2"
                  />
                ) : null}
                <div className="text-xs text-muted">
                  Или введи ключ вручную:
                  <code className="mt-1 block break-all rounded bg-surface p-2 text-white">
                    {setup.data.secret}
                  </code>
                </div>
              </div>
            )}
            <ErrorText error={setup.error} />
          </>
        ) : (
          <p className="text-sm text-muted">
            Введи код из приложения-аутентификатора. Проверка действует 12 часов.
          </p>
        )}
        {ready ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              confirm.mutate();
            }}
            className="space-y-3"
          >
            <Input
              label="Код"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
            <ErrorText error={confirm.error} />
            <Button
              type="submit"
              busy={confirm.isPending}
              disabled={code.length !== 6}
              className="w-full"
            >
              {needSetup ? 'Включить' : 'Подтвердить'}
            </Button>
          </form>
        ) : null}
        <Button kind="ghost" onClick={() => void logout()} className="w-full">
          Выйти
        </Button>
      </div>
    </div>
  );
}
