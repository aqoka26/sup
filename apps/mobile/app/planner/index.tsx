import { addDays, toLocalDate } from '@volt/calculations';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  deleteEvent,
  listEvents,
  loadActivity,
  monthGrid,
  setEventDone,
  type DayActivity,
} from '../../src/core/engagement/planner';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, Row, Screen } from '../../src/ui/components';
import { PLANNED_KIND_LABELS, WEEKDAY_SHORT } from '../../src/ui/labels';
import { colors, radii, spacing, t } from '../../src/ui/theme';

const monthFmt = new Intl.DateTimeFormat('ru-RU', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const dayFmt = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});
const shiftMonth = (month: string, delta: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
};

const MARKS: { key: keyof DayActivity; color: string; label: string }[] = [
  { key: 'workout', color: colors.primary, label: 'тренировка' },
  { key: 'food', color: colors.fats, label: 'питание' },
  { key: 'water', color: colors.protein, label: 'вода' },
  { key: 'measurement', color: colors.info, label: 'замер' },
  { key: 'recovery', color: colors.success, label: 'восстановление' },
];

/** Календарь: запланированные события и то, что фактически записано в каждый день. */
export default function Planner() {
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const grid = monthGrid(month);
  const from = `${month}-01`;
  const to = addDays(shiftMonth(month, 1) + '-01', -1);

  const { data } = useLiveQuery(
    async (db) => ({
      activity: await loadActivity(db, from, to),
      events: await listEvents(db, selected, selected),
    }),
    [from, to, selected],
  );

  const act = data?.activity.get(selected);
  const run = (fn: () => Promise<unknown>) => {
    setError(null);
    fn().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Ошибка'));
  };

  return (
    <Screen edges={['bottom']}>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <Button
            compact
            kind="ghost"
            label="‹"
            accessibilityHint="Предыдущий месяц"
            onPress={() => setMonth(shiftMonth(month, -1))}
          />
          <Text style={t.h3}>{monthFmt.format(new Date(`${month}-01T12:00:00Z`))}</Text>
          <Button
            compact
            kind="ghost"
            label="›"
            accessibilityHint="Следующий месяц"
            onPress={() => setMonth(shiftMonth(month, 1))}
          />
        </Row>
        <Row>
          {Object.values(WEEKDAY_SHORT).map((d) => (
            <Text key={d} style={[t.caption, { flex: 1, textAlign: 'center' }]}>
              {d}
            </Text>
          ))}
        </Row>
        {grid.map((week, wi) => (
          <Row key={wi}>
            {week.map((date, di) => {
              if (!date) return <View key={di} style={{ flex: 1, height: 48 }} />;
              const a = data?.activity.get(date);
              const marks = MARKS.filter((m) => a?.[m.key] === true);
              const isSel = date === selected;
              const label = [
                dayFmt.format(new Date(`${date}T12:00:00Z`)),
                ...marks.map((m) => m.label),
                a?.events ? `событий: ${a.events}` : '',
              ]
                .filter(Boolean)
                .join(', ');
              return (
                <Pressable
                  key={date}
                  onPress={() => setSelected(date)}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ selected: isSel }}
                  style={{
                    flex: 1,
                    height: 48,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: radii.sm,
                    borderWidth: date === today ? 1 : 0,
                    borderColor: colors.primary,
                    backgroundColor: isSel ? colors.surfaceSecondary : 'transparent',
                  }}
                >
                  <Text style={[t.body, date > today ? { color: colors.textSecondary } : null]}>
                    {Number(date.slice(8))}
                  </Text>
                  <Row style={{ gap: 2, minHeight: 6 }}>
                    {marks.map((m) => (
                      <View
                        key={m.key}
                        style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: m.color }}
                      />
                    ))}
                    {a?.events ? (
                      <View
                        style={{
                          width: 5,
                          height: 5,
                          borderRadius: 1,
                          backgroundColor: colors.textPrimary,
                        }}
                      />
                    ) : null}
                  </Row>
                </Pressable>
              );
            })}
          </Row>
        ))}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {[...MARKS, { key: 'events', color: colors.textPrimary, label: 'событие' }].map((m) => (
            <Row key={m.key} style={{ gap: 4 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: m.color }} />
              <Text style={t.caption}>{m.label}</Text>
            </Row>
          ))}
        </View>
      </Card>

      <Card title={dayFmt.format(new Date(`${selected}T12:00:00Z`))}>
        {act && MARKS.some((m) => act[m.key] === true) ? (
          <Text style={t.bodySecondary}>
            Записано:{' '}
            {MARKS.filter((m) => act[m.key] === true)
              .map((m) => m.label)
              .join(', ')}
          </Text>
        ) : (
          <Text style={t.bodySecondary}>
            {selected > today ? 'День впереди.' : 'Записей за день нет.'}
          </Text>
        )}
        {(data?.events ?? []).map((e) => (
          <View
            key={e.id}
            style={{
              gap: spacing.xxs,
              paddingVertical: spacing.xs,
              borderTopWidth: 1,
              borderTopColor: colors.divider,
            }}
          >
            <Row style={{ justifyContent: 'space-between', gap: spacing.sm }}>
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    t.bodyStrong,
                    e.completedAt ? { textDecorationLine: 'line-through' } : null,
                  ]}
                >
                  {e.localTime ? `${e.localTime} · ` : ''}
                  {e.title}
                </Text>
                <Text style={t.caption}>
                  {PLANNED_KIND_LABELS[e.kind]}
                  {e.remindBeforeMin !== null ? ` · напомнить за ${e.remindBeforeMin} мин` : ''}
                  {e.completedAt ? ' · выполнено' : ''}
                </Text>
              </View>
            </Row>
            <Row style={{ gap: spacing.sm, flexWrap: 'wrap' }}>
              <Button
                compact
                kind="secondary"
                label={e.completedAt ? 'Не выполнено' : 'Выполнено'}
                onPress={() => run(() => setEventDone(account.actions, e.id, !e.completedAt))}
              />
              <Button
                compact
                kind="ghost"
                label="Изменить"
                onPress={() => router.push(`/planner/event?id=${e.id}`)}
              />
              {e.kind === 'workout' && !e.completedAt && e.localDate === today ? (
                <Button
                  compact
                  label="К тренировкам"
                  onPress={() => router.push('/(tabs)/workouts')}
                />
              ) : null}
              <Button
                compact
                kind="ghost"
                label="Удалить"
                onPress={() => run(() => deleteEvent(account.actions, e.id))}
              />
            </Row>
          </View>
        ))}
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button
          label="Добавить событие"
          onPress={() => router.push(`/planner/event?date=${selected}`)}
        />
      </Card>
      <Text style={t.caption}>
        Пропущенный день не ломает ничего: календарь показывает, что было сделано, без штрафов.
      </Text>
    </Screen>
  );
}
