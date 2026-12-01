import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Text } from 'react-native';
import { describeError } from '../../src/core/api/client';
import { bmiCategory, calculateBmi, measurementSeries, summarizeSeries } from '@volt/calculations';
import { getActiveGoal, getProfile } from '../../src/core/data/queries';
import { listMeasurementsSince } from '../../src/core/progress/measurements';
import { SITE_LINKS } from '../../src/platform/config';
import { useApp, useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, Row, Screen } from '../../src/ui/components';
import { ACTIVITY_LABELS, GOAL_LABELS } from '../../src/ui/labels';
import { SyncIndicator } from '../../src/ui/SyncIndicator';
import { spacing, t } from '../../src/ui/theme';

const BMI_TEXT = {
  underweight: 'ниже нормы',
  normal: 'в пределах нормы',
  overweight: 'выше нормы',
  obese: 'значительно выше нормы',
} as const;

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
  const { data } = useLiveQuery(async (db) => {
    const ms = await listMeasurementsSince(db, null);
    return {
      profile: await getProfile(db),
      goal: await getActiveGoal(db),
      weight: summarizeSeries(measurementSeries(ms, 'weight').slice(-30)),
      fat: summarizeSeries(measurementSeries(ms, 'body_fat_percent')),
      waist: summarizeSeries(measurementSeries(ms, 'waist')),
    };
  }, []);
  const p = data?.profile;
  const g = data?.goal;
  const user = account.user;
  const lastWeight = data?.weight.last?.value ?? p?.currentWeightKg ?? null;
  const bmi = lastWeight && p?.heightCm ? calculateBmi(lastWeight, p.heightCm) : null;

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

      <Card title="Прогресс">
        <Info
          label="Вес"
          value={
            data?.weight.last
              ? `${data.weight.last.value} кг${data.weight.change !== null ? ` (${data.weight.change > 0 ? '+' : ''}${data.weight.change} за ${data.weight.count} замеров)` : ''}`
              : '—'
          }
        />
        <Info label="Процент жира" value={data?.fat.last ? `${data.fat.last.value}%` : '—'} />
        <Info label="Талия" value={data?.waist.last ? `${data.waist.last.value} см` : '—'} />
        {bmi !== null ? (
          <Info label="ИМТ" value={`${bmi} · ${BMI_TEXT[bmiCategory(bmi)]}`} />
        ) : null}
        {bmi !== null ? (
          <Text style={t.caption}>
            ИМТ не различает мышцы и жир: при большой мышечной массе он завышает оценку. Смотри на
            него вместе с талией и процентом жира.
          </Text>
        ) : null}
        <Row style={{ gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button compact label="Новый замер" onPress={() => router.push('/progress/measure')} />
          <Button
            compact
            kind="secondary"
            label="Графики"
            onPress={() => router.push('/progress/charts')}
          />
          <Button
            compact
            kind="secondary"
            label="Рекорды"
            onPress={() => router.push('/progress/strength')}
          />
          <Button
            compact
            kind="secondary"
            label="Карта мышц"
            onPress={() => router.push('/progress/muscles')}
          />
          {!user.isGuest ? (
            <Button
              compact
              kind="secondary"
              label="Отчёт ИИ"
              onPress={() => router.push('/progress/report')}
            />
          ) : null}
        </Row>
        <Row style={{ gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button
            compact
            kind="ghost"
            label="История замеров"
            onPress={() => router.push('/progress/measurements')}
          />
          <Button
            compact
            kind="ghost"
            label="Фото прогресса"
            onPress={() => router.push('/progress/photos')}
          />
          <Button
            compact
            kind="ghost"
            label="Восстановление"
            onPress={() => router.push('/recovery')}
          />
        </Row>
      </Card>

      <Card title="Планирование и мотивация">
        <Button kind="secondary" label="Календарь" onPress={() => router.push('/planner')} />
        <Button kind="secondary" label="Достижения" onPress={() => router.push('/achievements')} />
        <Button
          kind="secondary"
          label="Напоминания и уведомления"
          onPress={() => router.push('/settings/notifications')}
        />
      </Card>

      <Card title="Данные">
        <Button
          kind="secondary"
          label="Health Connect"
          onPress={() => router.push('/progress/health')}
        />
        <Button
          kind="secondary"
          label="Экспорт и импорт"
          onPress={() => router.push('/progress/data')}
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

      <Card title="Документы и поддержка">
        <Button
          kind="secondary"
          label="Политика конфиденциальности"
          onPress={() => void Linking.openURL(SITE_LINKS.privacy)}
        />
        <Button
          kind="secondary"
          label="Условия использования"
          onPress={() => void Linking.openURL(SITE_LINKS.terms)}
        />
        <Button
          kind="secondary"
          label="Написать в поддержку"
          onPress={() => void Linking.openURL(SITE_LINKS.support)}
        />
      </Card>

      <ErrorText>{error}</ErrorText>
      <Button kind="secondary" label="Выйти" onPress={confirmSignOut} />
      <Button kind="danger" label="Удалить аккаунт" onPress={confirmDelete} />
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
