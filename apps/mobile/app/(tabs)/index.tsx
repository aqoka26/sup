import { ACHIEVEMENTS, addDays, toLocalDate } from '@volt/calculations';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { addWater, undoLastWater, WATER_PRESETS_ML } from '../../src/core/data/actions';
import {
  getActiveGoal,
  getDayNutrition,
  getProfile,
  latestWeightKg,
  listMeasurements,
  listWaterForDay,
} from '../../src/core/data/queries';
import { listEvents } from '../../src/core/engagement/planner';
import { getEnabledHealthTypes } from '../../src/core/progress/health-connect';
import { getRecovery } from '../../src/core/progress/recovery';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, ProgressBar, Row, Screen } from '../../src/ui/components';
import { formatToday, GOAL_LABELS, greeting } from '../../src/ui/labels';
import { CalorieRing, MacroBars } from '../../src/ui/MacroBars';
import { ActiveWorkoutBanner } from '../../src/ui/ActiveWorkoutBanner';
import { QuickTiles, StatTile } from '../../src/ui/tiles';
import { SyncIndicator } from '../../src/ui/SyncIndicator';
import { colors, spacing, t } from '../../src/ui/theme';

export default function Home() {
  const account = useAccount();
  const now = new Date();
  const today = toLocalDate(now, account.actions.timeZone);
  const [error, setError] = useState<string | null>(null);

  const data = useLiveQuery(
    async (db) => {
      const [profile, goal, water, nutrition, measurements, events, lastAchievement, recovery, hc] =
        await Promise.all([
          getProfile(db),
          getActiveGoal(db),
          listWaterForDay(db, today),
          getDayNutrition(db, today),
          listMeasurements(db, 14),
          listEvents(db, today, today),
          db.first<{ achievement_id: string }>(
            'SELECT achievement_id FROM achievement_log ORDER BY unlocked_at DESC LIMIT 1',
          ),
          getRecovery(db, today),
          getEnabledHealthTypes(db),
        ]);
      const achievement = ACHIEVEMENTS.find((a) => a.id === lastAchievement?.achievement_id);
      return {
        profile,
        goal,
        water,
        nutrition,
        measurements,
        events,
        achievement,
        recovery,
        hcEnabled: hc.length > 0,
      };
    },
    [today],
  );
  const d = data.data;
  const waterTotal = d?.water.reduce((s, w) => s + w.amountMl, 0) ?? 0;
  const waterGoal = d?.goal?.waterMl ?? 0;
  const weight = d ? latestWeightKg(d.measurements) : null;
  const weekAgo = d?.measurements.find((m) => m.localDate <= addDays(today, -7));
  const weekAgoWeight = weekAgo ? latestWeightKg([weekAgo]) : null;

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить');
    }
  };

  return (
    <Screen>
      <View style={{ gap: spacing.xxs }}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={t.caption}>{formatToday(now)}</Text>
          <SyncIndicator />
        </Row>
        <Text style={t.h1}>
          {greeting(now)}
          {d?.profile?.displayName ? `, ${d.profile.displayName}` : ''}
        </Text>
        {d?.goal ? (
          <Text style={[t.body, { color: colors.primary }]}>{GOAL_LABELS[d.goal.goalType]}</Text>
        ) : null}
      </View>
      <ErrorText>{error ?? data.error}</ErrorText>
      <ActiveWorkoutBanner />
      <QuickTiles
        items={[
          { icon: 'restaurant-outline', label: 'Еда', onPress: () => router.push('/food/add') },
          {
            icon: 'barbell-outline',
            label: 'Тренировка',
            onPress: () => router.push('/(tabs)/workouts'),
          },
          { icon: 'scale-outline', label: 'Вес', onPress: () => router.push('/log-weight') },
          {
            icon: 'bed-outline',
            label: 'Сон и самочувствие',
            onPress: () => router.push('/recovery'),
          },
          {
            icon: 'body-outline',
            label: 'Замеры',
            onPress: () => router.push('/progress/measure'),
          },
          { icon: 'calendar-outline', label: 'Календарь', onPress: () => router.push('/planner') },
          {
            icon: 'trophy-outline',
            label: 'Достижения',
            onPress: () => router.push('/achievements'),
          },
          {
            icon: 'notifications-outline',
            label: 'Напоминания',
            onPress: () => router.push('/settings/notifications'),
          },
        ]}
      />

      {d?.goal ? (
        <Card title="Калории">
          <CalorieRing eaten={d.nutrition.calories} goal={d.goal.calories} />
          <MacroBars eaten={d.nutrition} goal={d.goal} />
        </Card>
      ) : null}

      <Card
        title="Активность"
        right={
          <Button
            compact
            kind="ghost"
            label={d?.hcEnabled ? 'Подробнее' : 'Подключить'}
            onPress={() => router.push(d?.hcEnabled ? '/recovery' : '/progress/health')}
          />
        }
      >
        <Row style={{ gap: spacing.xs }}>
          <StatTile
            icon="footsteps-outline"
            label="Шаги"
            value={d?.recovery?.steps != null ? d.recovery.steps.toLocaleString('ru-RU') : '—'}
          />
          <StatTile
            icon="moon-outline"
            label="Сон"
            value={
              d?.recovery?.sleepMinutes != null
                ? `${Math.floor(d.recovery.sleepMinutes / 60)} ч ${d.recovery.sleepMinutes % 60} м`
                : '—'
            }
          />
          <StatTile
            icon="heart-outline"
            label="Пульс покоя"
            value={d?.recovery?.restingHeartRate != null ? `${d.recovery.restingHeartRate}` : '—'}
          />
        </Row>
        {!d?.hcEnabled ? (
          <Text style={t.caption}>
            Подключи Health Connect, и шаги, сон и пульс будут подтягиваться сами.
          </Text>
        ) : null}
      </Card>

      <Card
        title="Вода"
        right={
          <Text style={t.caption}>
            {waterTotal} / {waterGoal} мл
          </Text>
        }
      >
        <ProgressBar
          value={waterTotal}
          max={waterGoal}
          color={colors.info}
          label={`Вода: ${waterTotal} из ${waterGoal} миллилитров`}
        />
        <Row>
          {WATER_PRESETS_ML.map((ml) => (
            <Button
              key={ml}
              compact
              kind="secondary"
              label={`+${ml}`}
              accessibilityHint={`Добавить ${ml} мл воды`}
              onPress={() => void run(() => addWater(account.actions, ml))}
            />
          ))}
        </Row>
        <Row>
          <View style={{ flex: 1 }}>
            <Button kind="ghost" label="Свой объём" onPress={() => router.push('/water')} />
          </View>
          <View style={{ flex: 1 }}>
            <Button
              kind="ghost"
              label="Отменить"
              accessibilityHint="Удалить последнюю запись воды за сегодня"
              disabled={!d?.water.length}
              onPress={() => void run(() => undoLastWater(account.actions))}
            />
          </View>
        </Row>
      </Card>

      <Card
        title="Вес"
        right={
          <Button
            compact
            kind="secondary"
            label="Записать"
            onPress={() => router.push('/log-weight')}
          />
        }
      >
        {weight !== null ? (
          <Row style={{ alignItems: 'flex-end' }}>
            <Text style={t.metricL}>{weight.toFixed(1)}</Text>
            <Text style={[t.bodySecondary, { marginBottom: 4 }]}>кг</Text>
            {weekAgoWeight !== null ? (
              <Text style={[t.caption, { marginLeft: 'auto', marginBottom: 4 }]}>
                за неделю {formatDelta(weight - weekAgoWeight)} кг
              </Text>
            ) : null}
          </Row>
        ) : (
          <Text style={t.bodySecondary}>Записей пока нет</Text>
        )}
      </Card>

      <Card
        title="Сегодня в плане"
        right={
          <Button compact kind="ghost" label="Календарь" onPress={() => router.push('/planner')} />
        }
      >
        {d?.events.length ? (
          d.events.map((e) => (
            <Text
              key={e.id}
              style={[t.body, e.completedAt ? { color: colors.textSecondary } : null]}
            >
              {e.completedAt ? '✓ ' : ''}
              {e.localTime ? `${e.localTime} · ` : ''}
              {e.title}
            </Text>
          ))
        ) : (
          <Text style={t.bodySecondary}>На сегодня ничего не запланировано</Text>
        )}
        {d?.achievement ? (
          <Text style={t.caption}>Последнее достижение: {d.achievement.title}</Text>
        ) : null}
      </Card>
    </Screen>
  );
}

function formatDelta(v: number): string {
  const r = Math.round(v * 10) / 10;
  return r > 0 ? `+${r.toFixed(1)}` : r.toFixed(1);
}
