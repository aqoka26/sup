import {
  isValidTime,
  REMINDER_CATEGORIES,
  WATER_INTERVALS_MIN,
  type IsoWeekday,
  type ReminderCategory,
  type ReminderSettings,
} from '@volt/calculations';
import { useEffect, useState } from 'react';
import { Linking, Switch, Text, View } from 'react-native';
import {
  expoPushToken,
  nativeScheduler,
  notificationPermission,
  requestNotificationPermission,
  type NotificationPermission,
} from '../../src/core/engagement/notifications-native';
import { refreshEngagement } from '../../src/core/engagement/refresh';
import {
  getReminderSettings,
  getTrainingWeekdays,
  REMINDER_HORIZON_DAYS,
  saveReminderSettings,
  setTrainingWeekdays,
} from '../../src/core/engagement/reminders';
import { useAccount } from '../../src/state/AppProvider';
import {
  Button,
  Card,
  Chips,
  ErrorText,
  Field,
  Loading,
  Row,
  Screen,
} from '../../src/ui/components';
import { REMINDER_CATEGORY_LABELS, WEEKDAY_SHORT } from '../../src/ui/labels';
import { colors, spacing, t } from '../../src/ui/theme';

type Wd = keyof typeof WEEKDAY_SHORT;
const WEEKDAYS = (Object.keys(WEEKDAY_SHORT) as Wd[]).map((v) => ({
  value: v,
  label: WEEKDAY_SHORT[v],
}));
const MAX_PER_DAY = ['3', '4', '6', '8', '12'] as const;
const LEADS = ['0', '10', '15', '30', '60'] as const;

/** Настройки напоминаний: категории, тихие часы, частота, время. Всё хранится на устройстве. */
export default function NotificationSettings() {
  const account = useAccount();
  const [s, setS] = useState<ReminderSettings | null>(null);
  const [days, setDays] = useState<IsoWeekday[]>([]);
  const [perm, setPerm] = useState<NotificationPermission | null>(null);
  const [times, setTimes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const loaded = await getReminderSettings(account.db);
      setS(loaded);
      setDays(await getTrainingWeekdays(account.db));
      setTimes({
        quietStart: loaded.quietHours?.start ?? '22:00',
        quietEnd: loaded.quietHours?.end ?? '08:00',
        workout: loaded.workout.time,
        waterFrom: loaded.water.from,
        waterTo: loaded.water.to,
        measure: loaded.measurements.time,
        report: loaded.weeklyReport.time,
        breakfast: loaded.mealTimes.breakfast,
        lunch: loaded.mealTimes.lunch,
        dinner: loaded.mealTimes.dinner,
      });
      setPerm(await notificationPermission().catch(() => 'undetermined' as const));
    })();
  }, [account.db]);

  if (!s) return <Loading />;
  const set = (patch: Partial<ReminderSettings>) => {
    setSaved(null);
    setS({ ...s, ...patch });
  };
  const toggle = (c: ReminderCategory, v: boolean) => set({ enabled: { ...s.enabled, [c]: v } });
  const time = (k: string) => times[k] ?? '';
  const setTime = (k: string, v: string) => {
    setSaved(null);
    setTimes({ ...times, [k]: v.trim() });
  };
  const timeError = (k: string) => (isValidTime(time(k)) ? null : 'Формат ЧЧ:ММ, например 08:30');

  const save = async () => {
    setError(null);
    const bad = Object.keys(times).filter((k) => !isValidTime(time(k)));
    if (bad.length) return setError('Проверь время: формат ЧЧ:ММ.');
    if (s.enabled.workout && days.length === 0)
      return setError('Выбери хотя бы один день тренировок.');
    const next: ReminderSettings = {
      ...s,
      quietHours: s.quietHours ? { start: time('quietStart'), end: time('quietEnd') } : null,
      workout: { time: time('workout') },
      water: { ...s.water, from: time('waterFrom'), to: time('waterTo') },
      measurements: { ...s.measurements, time: time('measure') },
      weeklyReport: { ...s.weeklyReport, time: time('report') },
      mealTimes: { breakfast: time('breakfast'), lunch: time('lunch'), dinner: time('dinner') },
    };
    await saveReminderSettings(account.db, next);
    await setTrainingWeekdays(account.db, days);
    setS(next);
    const granted = perm === 'granted';
    await refreshEngagement({
      db: account.db,
      api: account.api,
      timeZone: account.actions.timeZone,
      now: new Date(),
      scheduler: granted ? nativeScheduler : null,
      pushToken: expoPushToken,
    });
    setSaved(
      granted
        ? `Сохранено. Напоминания запланированы на ${REMINDER_HORIZON_DAYS} дней вперёд и обновляются при каждом открытии приложения.`
        : 'Сохранено. Разреши уведомления, чтобы они приходили.',
    );
  };

  return (
    <Screen edges={['bottom']}>
      <Card title="Разрешение">
        {perm === 'granted' ? (
          <Text style={t.body}>Уведомления разрешены.</Text>
        ) : (
          <>
            <Text style={t.bodySecondary}>
              {perm === 'denied'
                ? 'Уведомления запрещены в настройках Android. Включи их для VOLT FIT AI в настройках системы.'
                : 'Чтобы получать напоминания, разреши уведомления.'}
            </Text>
            <Button
              label={perm === 'denied' ? 'Открыть настройки' : 'Разрешить уведомления'}
              onPress={() =>
                perm === 'denied'
                  ? void Linking.openSettings()
                  : void requestNotificationPermission().then(setPerm)
              }
            />
          </>
        )}
      </Card>

      <Card title="Категории">
        {REMINDER_CATEGORIES.map((c) => (
          <Row key={c} style={{ justifyContent: 'space-between' }}>
            <Text style={t.body}>{REMINDER_CATEGORY_LABELS[c]}</Text>
            <Switch
              value={s.enabled[c]}
              onValueChange={(v) => toggle(c, v)}
              accessibilityLabel={REMINDER_CATEGORY_LABELS[c]}
              trackColor={{ true: colors.primary, false: colors.divider }}
            />
          </Row>
        ))}
      </Card>

      <Card title="Тихие часы">
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={t.body}>Не беспокоить</Text>
          <Switch
            value={s.quietHours !== null}
            onValueChange={(v) =>
              set({ quietHours: v ? { start: time('quietStart'), end: time('quietEnd') } : null })
            }
            accessibilityLabel="Тихие часы"
            trackColor={{ true: colors.primary, false: colors.divider }}
          />
        </Row>
        {s.quietHours ? (
          <Row style={{ gap: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <Field
                label="С"
                value={time('quietStart')}
                onChangeText={(v) => setTime('quietStart', v)}
                error={timeError('quietStart')}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Field
                label="До"
                value={time('quietEnd')}
                onChangeText={(v) => setTime('quietEnd', v)}
                error={timeError('quietEnd')}
              />
            </View>
          </Row>
        ) : null}
        <Text style={t.caption}>
          В тихие часы напоминания не приходят. Окончание отдыха во время тренировки приходит
          всегда.
        </Text>
      </Card>

      <Card title="Частота">
        <Text style={t.label}>Не больше напоминаний в день</Text>
        <Chips
          options={MAX_PER_DAY.map((v) => ({ value: v, label: v }))}
          value={String(s.maxPerDay) as (typeof MAX_PER_DAY)[number]}
          onChange={(v) => set({ maxPerDay: Number(v) })}
        />
        <Text style={t.caption}>
          Если напоминаний больше, сначала остаются твои события и тренировки, вода — в последнюю
          очередь.
        </Text>
      </Card>

      {s.enabled.workout ? (
        <Card title="Тренировки">
          <Text style={t.label}>Дни тренировок</Text>
          <Chips
            options={WEEKDAYS}
            multiple
            value={days.map(String) as Wd[]}
            onChange={(v) => {
              const d = Number(v) as IsoWeekday;
              setSaved(null);
              setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort());
            }}
          />
          <Field
            label="Время напоминания"
            value={time('workout')}
            onChangeText={(v) => setTime('workout', v)}
            error={timeError('workout')}
          />
          <Text style={t.caption}>
            В день, когда тренировка уже записана, напоминания нет. Событие тренировки в календаре
            заменяет напоминание по дням недели.
          </Text>
        </Card>
      ) : null}

      {s.enabled.water ? (
        <Card title="Вода">
          <Row style={{ gap: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <Field
                label="С"
                value={time('waterFrom')}
                onChangeText={(v) => setTime('waterFrom', v)}
                error={timeError('waterFrom')}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Field
                label="До"
                value={time('waterTo')}
                onChangeText={(v) => setTime('waterTo', v)}
                error={timeError('waterTo')}
              />
            </View>
          </Row>
          <Text style={t.label}>Интервал</Text>
          <Chips
            options={WATER_INTERVALS_MIN.map((m) => ({
              value: String(m),
              label: m % 60 ? `${m / 60} ч`.replace('.', ',') : `${m / 60} ч`,
            }))}
            value={String(s.water.intervalMinutes)}
            onChange={(v) => set({ water: { ...s.water, intervalMinutes: Number(v) } })}
          />
          <Text style={t.caption}>
            Когда дневная цель по воде выполнена, напоминания на сегодня снимаются.
          </Text>
        </Card>
      ) : null}

      {s.enabled.measurements ? (
        <Card title="Замеры">
          <Chips
            options={WEEKDAYS}
            value={String(s.measurements.weekday) as Wd}
            onChange={(v) =>
              set({ measurements: { ...s.measurements, weekday: Number(v) as IsoWeekday } })
            }
          />
          <Field
            label="Время"
            value={time('measure')}
            onChangeText={(v) => setTime('measure', v)}
            error={timeError('measure')}
          />
        </Card>
      ) : null}

      {s.enabled.weekly_report ? (
        <Card title="Итоги недели">
          <Chips
            options={WEEKDAYS}
            value={String(s.weeklyReport.weekday) as Wd}
            onChange={(v) =>
              set({ weeklyReport: { ...s.weeklyReport, weekday: Number(v) as IsoWeekday } })
            }
          />
          <Field
            label="Время"
            value={time('report')}
            onChangeText={(v) => setTime('report', v)}
            error={timeError('report')}
          />
        </Card>
      ) : null}

      {s.enabled.meals ? (
        <Card title="Питание">
          <Row style={{ gap: spacing.sm }}>
            {(
              [
                ['breakfast', 'Завтрак'],
                ['lunch', 'Обед'],
                ['dinner', 'Ужин'],
              ] as const
            ).map(([k, label]) => (
              <View key={k} style={{ flex: 1 }}>
                <Field
                  label={label}
                  value={time(k)}
                  onChangeText={(v) => setTime(k, v)}
                  error={timeError(k)}
                />
              </View>
            ))}
          </Row>
          <Text style={t.caption}>
            Если приём пищи уже записан в дневник, напоминание о нём на сегодня снимается.
          </Text>
        </Card>
      ) : null}

      {s.enabled.meals || s.enabled.custom ? (
        <Card title="События календаря">
          <Text style={t.label}>Напоминать о приёме пищи и тренировке со временем за</Text>
          <Chips
            options={LEADS.map((v) => ({ value: v, label: v === '0' ? 'в момент' : `${v} мин` }))}
            value={String(s.leadMinutes) as (typeof LEADS)[number]}
            onChange={(v) => set({ leadMinutes: Number(v) })}
          />
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={t.body}>Показывать названия событий</Text>
              <Text style={t.caption}>
                По умолчанию текст нейтральный: названия могут быть личными и видны на экране.
              </Text>
            </View>
            <Switch
              value={s.showEventTitles}
              onValueChange={(v) => set({ showEventTitles: v })}
              accessibilityLabel="Показывать названия событий"
              trackColor={{ true: colors.primary, false: colors.divider }}
            />
          </Row>
        </Card>
      ) : null}

      {error ? <ErrorText>{error}</ErrorText> : null}
      {saved ? <Text style={[t.body, { color: colors.success }]}>{saved}</Text> : null}
      <Button
        label="Сохранить"
        onPress={() =>
          void save().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Ошибка'))
        }
      />
      <Text style={t.caption}>
        Напоминания — локальные: планируются на телефоне на {REMINDER_HORIZON_DAYS} дней вперёд по
        часовому поясу из профиля и работают без интернета. Если долго не открывать приложение,
        новые не добавляются — это намеренно. Тексты не содержат веса, калорий и других личных
        данных. Итоги недели могут приходить push-уведомлением, если оно настроено в сборке
        приложения.
      </Text>
    </Screen>
  );
}
