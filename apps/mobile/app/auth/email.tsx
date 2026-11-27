import { emailSchema, passwordSchema } from '@volt/validation';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { describeError } from '../../src/core/api/client';
import { useApp } from '../../src/state/AppProvider';
import { Button, Chips, ErrorText, Field, Screen } from '../../src/ui/components';
import { spacing, t } from '../../src/ui/theme';

type Mode = 'login' | 'register';

export default function EmailAuth() {
  const { loginWithEmail, registerWithEmail, account } = useApp();
  const isGuest = account?.user.isGuest ?? false;
  const [mode, setMode] = useState<Mode>(isGuest ? 'register' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});

  const submit = async () => {
    const e = emailSchema.safeParse(email);
    const p =
      mode === 'register' ? passwordSchema.safeParse(password) : { success: password.length > 0 };
    const errs: { email?: string; password?: string } = {};
    if (!e.success) errs.email = 'Проверь адрес электронной почты';
    if (!p.success)
      errs.password = mode === 'register' ? 'Пароль от 10 до 128 символов' : 'Введи пароль';
    setFieldErrors(errs);
    if (!e.success || !p.success) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'register') await registerWithEmail({ email: e.data, password });
      else await loginWithEmail({ email: e.data, password });
      router.replace('/');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Chips
        options={[
          { value: 'login', label: 'Вход' },
          { value: 'register', label: 'Регистрация' },
        ]}
        value={mode}
        onChange={(m) => setMode(m)}
      />
      {isGuest ? (
        <Text style={t.bodySecondary}>
          {mode === 'register'
            ? 'Все записи, сделанные без регистрации, перейдут в новый аккаунт.'
            : 'При входе в существующий аккаунт записи гостевого режима останутся на этом телефоне, но не попадут в аккаунт. Чтобы сохранить их, выбери «Регистрация».'}
        </Text>
      ) : null}
      <View style={{ gap: spacing.sm }}>
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoComplete="email"
          error={fieldErrors.email}
        />
        <Field
          label="Пароль"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoComplete={mode === 'register' ? 'new-password' : 'password'}
          error={fieldErrors.password}
          hint={mode === 'register' ? 'Не короче 10 символов' : undefined}
        />
      </View>
      <ErrorText>{error}</ErrorText>
      <Button
        label={mode === 'register' ? 'Создать аккаунт' : 'Войти'}
        onPress={() => void submit()}
        loading={busy}
      />
      <Text style={t.caption}>
        Вход через Google появится после настройки OAuth-клиента в Google Cloud.
      </Text>
    </Screen>
  );
}
