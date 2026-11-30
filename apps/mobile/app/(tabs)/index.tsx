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
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, ProgressBar, Row, Screen } from '../../src/ui/components';
import { formatToday, GOAL_LABELS, greeting } from '../../src/ui/labels';
import { CalorieRing, MacroBars } from '../../src/ui/MacroBars';
import { ActiveWorkoutBanner } from '../../src/ui/ActiveWorkoutBanner';
import { SyncIndicator } from '../../src/ui/SyncIndicator';
import { colors, spacing, t } from '../../src/ui/theme';

export default function Home() {
  const account = useAccount();
  const now = new Date();
  const today = toLocalDate(now, account.actions.timeZone);
  const [error, setError] = useState<string | null>(null);

  const data = useLiveQuery(
    async (db) => {
      const [profile, goal, water, nutrition, measurements, events, lastAchievement] =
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
        ]);
      const achievement = ACHIEVEMENTS.find((a) => a.id === lastAchievement?.achievement_id);
      return { profile, goal, water, nutrition, measurements, events, achievement };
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

      {d?.goal ? (
        <Card title="Калории">
          <CalorieRing eaten={d.nutrition.calories} goal={d.goal.calories} />
          <MacroBars eaten={d.nutrition} goal={d.goal} />
        </Card>
      ) : null}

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
        <Row style={{ flexWrap: 'wrap', gap: spacing.sm }}>
          <Button
            compact
            kind="ghost"
            label="Достижения"
            onPress={() => router.push('/achievements')}
          />
          <Button
            compact
            kind="ghost"
            label="Напоминания"
            onPress={() => router.push('/settings/notifications')}
          />
        </Row>
      </Card>

      <Card title="Быстрые действия">
        <Row style={{ flexWrap: 'wrap' }}>
          <Button
            compact
            kind="secondary"
            label="Записать вес"
            onPress={() => router.push('/log-weight')}
          />
          <Button
            compact
            kind="secondary"
            label="Добавить воду"
            onPress={() => router.push('/water')}
          />
          <Button
            compact
            kind="secondary"
            label="Питание"
            onPress={() => router.push('/(tabs)/nutrition')}
          />
          <Button
            compact
            kind="secondary"
            label="Тренировки"
            onPress={() => router.push('/(tabs)/workouts')}
          />
          <Button
            compact
            kind="secondary"
            label="Самочувствие и сон"
            onPress={() => router.push('/recovery')}
          />
          <Button
            compact
            kind="secondary"
            label="Замеры"
            onPress={() => router.push('/progress/measure')}
          />
        </Row>
      </Card>
    </Screen>
  );
}

function formatDelta(v: number): string {
  const r = Math.round(v * 10) / 10;
  return r > 0 ? `+${r.toFixed(1)}` : r.toFixed(1);
}
