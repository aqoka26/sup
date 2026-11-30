import { isValidTime, toLocalDate } from '@volt/calculations';
import { PLANNED_EVENT_KINDS } from '@volt/validation';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { addEvent, deleteEvent, getEvent, updateEvent } from '../../src/core/engagement/planner';
import { getProgram } from '../../src/core/training/catalog';
import { ACTIVE_PROGRAM_KEY, getSetting } from '../../src/core/training/workout';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Chips, ErrorText, Field, Screen } from '../../src/ui/components';
import { PLANNED_KIND_LABELS } from '../../src/ui/labels';
import { t } from '../../src/ui/theme';

type Kind = (typeof PLANNED_EVENT_KINDS)[number];
const REMIND = ['none', '0', '15', '30', '60', '120'] as const;
type Remind = (typeof REMIND)[number];
const REPEAT = ['1', '4', '8', '12'] as const;
type Repeat = (typeof REPEAT)[number];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const defaultTitle: Record<Kind, string> = {
  workout: 'Тренировка',
  meal: 'Приём пищи',
  measurement: 'Замеры',
  sleep: 'Отбой',
  recovery: 'Восстановление',
  custom: '',
};

/** Создание и изменение события календаря. */
export default function EventForm() {
  const params = useLocalSearchParams<{ id?: string; date?: string }>();
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [kind, setKind] = useState<Kind>('workout');
  const [title, setTitle] = useState(defaultTitle.workout);
  const [date, setDate] = useState(params.date ?? today);
  const [time, setTime] = useState('');
  const [duration, setDuration] = useState('');
  const [remind, setRemind] = useState<Remind>('30');
  const [repeat, setRepeat] = useState<Repeat>('1');
  const [programDayId, setProgramDayId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(!params.id);

  const { data } = useLiveQuery(async (db) => {
    const pid = await getSetting(db, ACTIVE_PROGRAM_KEY);
    return { program: pid ? await getProgram(db, pid) : null };
  }, []);

  useEffect(() => {
    if (!params.id) return;
    void getEvent(account.db, params.id).then((e) => {
      if (!e) return;
      setKind(e.kind);
      setTitle(e.title);
      setDate(e.localDate);
      setTime(e.localTime ?? '');
      setDuration(e.durationMin ? String(e.durationMin) : '');
      setRemind(
        e.remindBeforeMin === null
          ? 'none'
          : (REMIND as readonly string[]).includes(String(e.remindBeforeMin))
            ? (String(e.remindBeforeMin) as Remind)
            : '30',
      );
      setProgramDayId(e.programDayId);
      setNotes(e.notes ?? '');
      setLoaded(true);
    });
  }, [params.id, account.db]);

  if (!loaded) return null;

  const save = async () => {
    setError(null);
    if (!DATE_RE.test(date)) return setError('Дата в формате ГГГГ-ММ-ДД');
    if (time && !isValidTime(time)) return setError('Время в формате ЧЧ:ММ');
    if (!title.trim()) return setError('Укажи название');
    const durationMin = duration ? Number(duration) : null;
    if (
      durationMin !== null &&
      (!Number.isInteger(durationMin) || durationMin < 1 || durationMin > 1440)
    )
      return setError('Длительность — целое число минут от 1 до 1440');
    const data = {
      kind,
      title: title.trim(),
      localDate: date,
      localTime: time || null,
      durationMin,
      remindBeforeMin: remind === 'none' ? null : Number(remind),
      programDayId: kind === 'workout' ? programDayId : null,
      notes: notes.trim() || null,
    };
    if (params.id) await updateEvent(account.actions, params.id, data);
    else await addEvent(account.actions, { ...data, repeatWeeks: Number(repeat) });
    router.back();
  };

  return (
    <Screen edges={['bottom']}>
      <Chips
        options={PLANNED_EVENT_KINDS.map((k) => ({ value: k, label: PLANNED_KIND_LABELS[k] }))}
        value={kind}
        onChange={(k) => {
          if (!title.trim() || title === defaultTitle[kind]) setTitle(defaultTitle[k]);
          setKind(k);
        }}
      />
      <Field label="Название" value={title} onChangeText={setTitle} />
      <Field label="Дата" value={date} onChangeText={setDate} placeholder="ГГГГ-ММ-ДД" />
      <Field
        label="Время"
        value={time}
        onChangeText={(v) => setTime(v.trim())}
        placeholder="ЧЧ:ММ, можно оставить пустым"
        hint="Без времени событие — на весь день и без напоминания (кроме тренировки)"
      />
      <Field
        label="Длительность, мин"
        value={duration}
        onChangeText={setDuration}
        keyboardType="number-pad"
      />
      <Text style={t.label}>Напомнить</Text>
      <Chips
        options={REMIND.map((r) => ({
          value: r,
          label: r === 'none' ? 'не напоминать' : r === '0' ? 'в момент события' : `за ${r} мин`,
        }))}
        value={remind}
        onChange={setRemind}
      />
      {kind === 'workout' && data?.program ? (
        <>
          <Text style={t.label}>День программы «{data.program.name}»</Text>
          <Chips
            options={[
              { value: '', label: 'Не выбран' },
              ...data.program.days.map((d) => ({ value: d.id, label: d.name })),
            ]}
            value={programDayId ?? ''}
            onChange={(v) => setProgramDayId(v || null)}
          />
        </>
      ) : null}
      {!params.id ? (
        <>
          <Text style={t.label}>Повторять каждую неделю</Text>
          <Chips
            options={REPEAT.map((r) => ({ value: r, label: r === '1' ? 'нет' : `${r} нед.` }))}
            value={repeat}
            onChange={setRepeat}
          />
        </>
      ) : null}
      <Field label="Заметка" value={notes} onChangeText={setNotes} />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button
        label="Сохранить"
        onPress={() =>
          void save().catch((e: unknown) => setError(e instanceof Error ? e.message : 'Ошибка'))
        }
      />
      {params.id ? (
        <Button
          kind="ghost"
          label="Удалить событие"
          onPress={() =>
            void deleteEvent(account.actions, params.id!)
              .then(() => router.back())
              .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Ошибка'))
          }
        />
      ) : null}
    </Screen>
  );
}
