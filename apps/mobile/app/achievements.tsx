import { addDays, toLocalDate, weekStart, weeklyStreak } from '@volt/calculations';
import { Text, View } from 'react-native';
import { loadAchievements } from '../src/core/engagement/achievements';
import { loadActivity } from '../src/core/engagement/planner';
import { getTrainingWeekdays } from '../src/core/engagement/reminders';
import { useAccount, useLiveQuery } from '../src/state/AppProvider';
import { Card, Loading, ProgressBar, Row, Screen } from '../src/ui/components';
import { ACHIEVEMENT_CATEGORY_LABELS, WEEKDAY_SHORT } from '../src/ui/labels';
import { colors, spacing, t } from '../src/ui/theme';

const WEEKS = 12;
const dateFmt = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/** Коллекция наград, серия регулярных недель и календарь активности за 12 недель. */
export default function Achievements() {
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const start = addDays(weekStart(today), -(WEEKS - 1) * 7);

  const { data } = useLiveQuery(
    async (db) => {
      const view = await loadAchievements(db, today);
      const perWeek = (await getTrainingWeekdays(db)).length;
      const activity = await loadActivity(db, start, today);
      const workoutDates = (
        await db.all<{ d: string }>(
          `SELECT local_date AS d FROM workout_sessions WHERE deleted_at IS NULL AND status = 'completed'`,
        )
      ).map((r) => r.d);
      return { view, perWeek, activity, streak: weeklyStreak(workoutDates, perWeek, today) };
    },
    [today, start],
  );
  if (!data) return <Loading />;

  const { view, perWeek, activity, streak } = data;
  const unlocked = view.items.filter((a) => a.unlocked).length;
  const categories = [...new Set(view.items.map((a) => a.def.category))];
  const weeks = Array.from({ length: WEEKS }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)),
  );
  const level = (date: string) => {
    const a = activity.get(date);
    if (!a) return 0;
    return [a.workout, a.food, a.water, a.measurement, a.recovery].filter(Boolean).length;
  };
  const shade = (n: number) =>
    n === 0 ? colors.surfaceSecondary : n === 1 ? '#3D4D14' : n === 2 ? '#6B8A12' : colors.primary;

  return (
    <Screen edges={['bottom']}>
      <Card title="Регулярность">
        <Text style={t.metricL}>{streak.current} нед.</Text>
        <Text style={t.bodySecondary}>
          подряд с {perWeek} и более тренировками в неделю · лучшая серия {streak.best} нед.
        </Text>
        <Text style={t.caption}>
          Текущая неделя засчитывается, как только цель выполнена; до конца недели серия не
          сбрасывается. Цель по числу тренировок — в настройках напоминаний.
        </Text>
      </Card>

      <Card title="Активность за 12 недель">
        <Row style={{ gap: 3, alignItems: 'flex-start' }}>
          <View style={{ gap: 3, marginRight: 4 }}>
            {Object.values(WEEKDAY_SHORT).map((d) => (
              <Text key={d} style={[t.caption, { height: 16, fontSize: 10, lineHeight: 16 }]}>
                {d}
              </Text>
            ))}
          </View>
          {weeks.map((week) => (
            <View key={week[0]} style={{ gap: 3, flex: 1 }}>
              {week.map((date) => (
                <View
                  key={date}
                  accessibilityLabel={`${date}: записей ${level(date)}`}
                  style={{
                    height: 16,
                    borderRadius: 3,
                    backgroundColor: date > today ? 'transparent' : shade(level(date)),
                  }}
                />
              ))}
            </View>
          ))}
        </Row>
        <Text style={t.caption}>
          Чем ярче клетка, тем больше записано за день: тренировка, питание, вода, замер,
          восстановление.
        </Text>
      </Card>

      <Text style={t.h3}>
        Награды: {unlocked} из {view.items.length}
      </Text>
      {categories.map((cat) => (
        <Card key={cat} title={ACHIEVEMENT_CATEGORY_LABELS[cat]}>
          {view.items
            .filter((a) => a.def.category === cat)
            .map((a) => (
              <View key={a.def.id} style={{ gap: spacing.xxs, opacity: a.unlocked ? 1 : 0.75 }}>
                <Row style={{ justifyContent: 'space-between', gap: spacing.sm }}>
                  <Text style={[t.bodyStrong, { flex: 1 }]}>
                    {a.unlocked ? '★ ' : '☆ '}
                    {a.def.title}
                  </Text>
                  <Text style={t.caption}>
                    {a.unlocked
                      ? a.unlockedAt
                        ? dateFmt.format(new Date(a.unlockedAt))
                        : 'получено'
                      : `${Math.min(a.value, a.def.threshold)} / ${a.def.threshold}`}
                  </Text>
                </Row>
                <Text style={t.bodySecondary}>{a.def.description}</Text>
                {!a.unlocked && a.def.threshold > 1 ? (
                  <ProgressBar value={a.value} max={a.def.threshold} label={a.def.title} />
                ) : null}
              </View>
            ))}
        </Card>
      ))}
      <Text style={t.caption}>
        Награды отмечают регулярность и привычки. Здесь нет наград за быстрое похудение, голодание
        или тренировки через боль, а пропуск тренировки ничего не отнимает.
      </Text>
    </Screen>
  );
}
