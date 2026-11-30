import type { WidgetSnapshot } from '../core/engagement/widget';
import { FlexWidget, TextWidget } from 'react-native-android-widget';

/** Нативный виджет «Сегодня». Цвета — из дизайн-системы (тёмная тема). */
export const TODAY_WIDGET = 'VoltToday';

const C = {
  bg: '#171B21',
  text: '#FFFFFF',
  muted: '#8E96A4',
  primary: '#CCFF00',
  onPrimary: '#0D0F12',
  protein: '#00E5FF',
  fats: '#FF9F1C',
  carbs: '#FF3B5C',
} as const;

const fmtDate = (iso: string, today: string) => {
  if (iso === today) return 'сегодня';
  const d = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat('ru-RU', {
    weekday: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(d);
};

function Macro({
  label,
  color,
  v,
}: {
  label: string;
  color: `#${string}`;
  v: { eaten: number; target: number | null };
}) {
  return (
    <TextWidget
      text={`${label} ${v.eaten}${v.target !== null ? `/${v.target}` : ''}`}
      style={{ fontSize: 12, color }}
    />
  );
}

/**
 * `snapshot` — последний сохранённый приложением снимок; `today` — текущая дата.
 * Если снимок за другой день, дневные цифры не показываются (они уже неактуальны).
 */
export function TodayWidget({
  snapshot,
  today,
}: {
  snapshot: WidgetSnapshot | null;
  today: string;
}) {
  const fresh = snapshot !== null && snapshot.date === today;
  const left =
    fresh && snapshot.calories.target !== null
      ? snapshot.calories.target - snapshot.calories.eaten
      : null;
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{
        height: 'match_parent',
        width: 'match_parent',
        backgroundColor: C.bg,
        borderRadius: 20,
        padding: 12,
        flexDirection: 'column',
        justifyContent: 'space-between',
      }}
    >
      {!fresh ? (
        <FlexWidget style={{ flexDirection: 'column' }}>
          <TextWidget
            text="VOLT FIT AI"
            style={{ fontSize: 14, color: C.primary, fontWeight: 'bold' }}
          />
          <TextWidget
            text={
              snapshot === null
                ? 'Открой приложение, чтобы показать данные'
                : 'Открой приложение, чтобы обновить данные за сегодня'
            }
            style={{ fontSize: 13, color: C.muted }}
          />
        </FlexWidget>
      ) : (
        <FlexWidget style={{ flexDirection: 'column' }}>
          <TextWidget
            text={
              left === null
                ? `${snapshot.calories.eaten} ккал съедено`
                : left >= 0
                  ? `Осталось ${left} ккал`
                  : `Сверх цели ${-left} ккал`
            }
            style={{ fontSize: 18, color: C.text, fontWeight: 'bold' }}
          />
          <FlexWidget style={{ flexDirection: 'row', flexGap: 8 }}>
            <Macro label="Б" color={C.protein} v={snapshot.macros.proteinG} />
            <Macro label="Ж" color={C.fats} v={snapshot.macros.fatG} />
            <Macro label="У" color={C.carbs} v={snapshot.macros.carbsG} />
          </FlexWidget>
          <TextWidget
            text={
              snapshot.nextWorkout
                ? `Тренировка ${fmtDate(snapshot.nextWorkout.date, today)}${snapshot.nextWorkout.time ? ` в ${snapshot.nextWorkout.time}` : ''}: ${snapshot.nextWorkout.title}`
                : 'Тренировка не запланирована'
            }
            maxLines={1}
            truncate="END"
            style={{ fontSize: 12, color: C.muted }}
          />
        </FlexWidget>
      )}
      <FlexWidget
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          width: 'match_parent',
        }}
      >
        <TextWidget
          text={
            fresh
              ? `Вода ${snapshot.water.ml}${snapshot.water.target !== null ? ` / ${snapshot.water.target}` : ''} мл`
              : 'Вода'
          }
          style={{ fontSize: 13, color: C.protein }}
        />
        <FlexWidget
          clickAction="OPEN_URI"
          clickActionData={{ uri: 'voltfit://water?add=250' }}
          style={{
            backgroundColor: C.primary,
            borderRadius: 12,
            paddingHorizontal: 10,
            paddingVertical: 6,
          }}
        >
          <TextWidget
            text="+250 мл"
            style={{ fontSize: 13, color: C.onPrimary, fontWeight: 'bold' }}
          />
        </FlexWidget>
      </FlexWidget>
    </FlexWidget>
  );
}
