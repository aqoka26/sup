import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Text } from 'react-native';
import { describeError } from '../../src/core/api/client';
import { getActiveGoal, getProfile } from '../../src/core/data/queries';
import { useApp, useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, Row, Screen } from '../../src/ui/components';
import { ACTIVITY_LABELS, GOAL_LABELS } from '../../src/ui/labels';
import { SyncIndicator } from '../../src/ui/SyncIndicator';
import { t } from '../../src/ui/theme';

const dateTimeFmt = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export default function Profile() {
  const { syncStatus, syncNow, syncing, signOut, deleteAccount } = useApp();
  const account = useAccount();
  const [error, setError] = useState<string | null>(null);
  const { data } = useLiveQuery(
    async (db) => ({ profile: await getProfile(db), goal: await getActiveGoal(db) }),
    [],
  );
  const p = data?.profile;
  const g = data?.goal;
  const user = account.user;

  const confirmSignOut = () => {
    Alert.alert(
      'Выйти?',
      user.isGuest
        ? 'Гостевой аккаунт не привязан к email: после выхода вернуться к этим данным будет нельзя. Сначала создай аккаунт.'
        : 'Неотправленные изменения будут отправлены перед выходом, если есть интернет.',
      [
        { text: 'Отмена', style: 'cancel' },
        { text: 'Выйти', style: 'destructive', onPress: () => void signOut() },
      ],
    );
  };

  const confirmDelete = () => {
    Alert.alert(
      'Удалить аккаунт?',
      'Профиль, журналы и файлы будут удалены с сервера и с этого телефона без возможности восстановления.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить навсегда',
          style: 'destructive',
          onPress: () => {
            setError(null);
            deleteAccount().catch((e: unknown) => setError(describeError(e)));
          },
        },
      ],
    );
  };

  return (
    <Screen>
      <Text style={t.h1}>{p?.displayName || 'Профиль'}</Text>
      <Card title="Аккаунт">
        <Text style={t.body}>{user.isGuest ? 'Гостевой режим' : (user.email ?? 'Аккаунт')}</Text>
        {user.isGuest ? (
          <>
            <Text style={t.bodySecondary}>
              Создай аккаунт, чтобы не потерять данные при смене телефона. Все записи сохранятся.
            </Text>
            <Button label="Создать аккаунт" onPress={() => router.push('/auth/email')} />
          </>
        ) : null}
      </Card>

      <Card title="Параметры">
        <Info label="Рост" value={p?.heightCm ? `${p.heightCm} см` : '—'} />
        <Info label="Вес" value={p?.currentWeightKg ? `${p.currentWeightKg} кг` : '—'} />
        <Info label="Желаемый вес" value={p?.targetWeightKg ? `${p.targetWeightKg} кг` : '—'} />
        <Info
          label="Активность"
          value={p?.activityLevel ? ACTIVITY_LABELS[p.activityLevel] : '—'}
        />
        <Button
          kind="secondary"
          label="Пройти анкету заново"
          onPress={() => router.push('/onboarding')}
        />
      </Card>

      {g ? (
        <Card title="Цель">
          <Text style={t.body}>{GOAL_LABELS[g.goalType]}</Text>
          <Text style={t.bodySecondary}>
            {g.calories} ккал · Б {g.proteinG} · Ж {g.fatG} · У {g.carbsG} · вода {g.waterMl} мл
          </Text>
        </Card>
      ) : null}

      <Card title="Синхронизация" right={<SyncIndicator />}>
        <Text style={t.bodySecondary}>
          {syncStatus?.lastSyncAt
            ? `Последняя: ${dateTimeFmt.format(new Date(syncStatus.lastSyncAt))}`
            : 'Ещё не выполнялась'}
        </Text>
        <Button
          kind="secondary"
          label="Синхронизировать сейчас"
          loading={syncing}
          onPress={() => void syncNow()}
        />
        {syncStatus?.conflicts ? (
          <Button
            kind="secondary"
            label={`Разобрать конфликты (${syncStatus.conflicts})`}
            onPress={() => router.push('/conflicts')}
          />
        ) : null}
      </Card>

      <ErrorText>{error}</ErrorText>
      <Button kind="secondary" label="Выйти" onPress={confirmSignOut} />
      {!user.isGuest ? (
        <Button kind="danger" label="Удалить аккаунт" onPress={confirmDelete} />
      ) : null}
    </Screen>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <Row style={{ justifyContent: 'space-between' }}>
      <Text style={t.bodySecondary}>{label}</Text>
      <Text style={t.body}>{value}</Text>
    </Row>
  );
}
