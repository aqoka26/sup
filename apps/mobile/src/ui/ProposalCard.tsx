import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MEMORY_CATEGORY_LABELS, type Proposal } from '../core/ai/coach';
import { Button, ErrorText, Row } from './components';
import { colors, radii, spacing, t } from './theme';

const MEALS: Record<string, string> = {
  breakfast: 'Завтрак',
  lunch: 'Обед',
  dinner: 'Ужин',
  snack: 'Перекус',
};
const UNITS: Record<string, string> = { g: 'г', ml: 'мл', serving: 'порц.' };
const fmt = (v: number | null, unit: string) =>
  v === null ? 'неизвестно' : `${Math.round(v * 10) / 10} ${unit}`;

const TITLES: Record<Proposal['type'], string> = {
  food_entry: 'Запись в дневник питания',
  goal_update: 'Новая дневная норма',
  memory_entry: 'Запомнить',
  planned_event: 'Календарь',
};

const EVENT_KINDS: Record<string, string> = {
  workout: 'Тренировка',
  meal: 'Питание',
  measurement: 'Замеры',
  sleep: 'Сон',
  recovery: 'Восстановление',
  custom: 'Событие',
};
const dateFmt = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'short',
  day: 'numeric',
  month: 'long',
});

const STATUS_TEXT: Record<string, string> = {
  accepted: 'Применено',
  rejected: 'Отклонено',
  expired: 'Срок предложения истёк',
  failed: 'Не удалось применить',
};

function Details({ p }: { p: Proposal }) {
  if (p.type === 'food_entry') {
    const f = p.payload;
    return (
      <View style={{ gap: spacing.xxs }}>
        <Text style={t.bodyStrong}>{f.name}</Text>
        <Text style={t.bodySecondary}>
          {MEALS[f.meal]} · {f.localDate} · {f.amount} {UNITS[f.unit]}
        </Text>
        <Text style={t.body}>
          {Math.round(f.calories)} ккал · Б {fmt(f.proteinG, 'г')} · Ж {fmt(f.fatG, 'г')} · У{' '}
          {fmt(f.carbsG, 'г')}
        </Text>
        {f.isEstimate ? (
          <Text style={[t.caption, { color: colors.warning }]}>Оценка, проверь значения</Text>
        ) : null}
      </View>
    );
  }
  if (p.type === 'goal_update') {
    const g = p.payload;
    return (
      <View style={{ gap: spacing.xxs }}>
        <Text style={t.bodyStrong}>
          {g.calories} ккал · Б {g.proteinG} г · Ж {g.fatG} г · У {g.carbsG} г
        </Text>
        {g.waterMl !== null ? <Text style={t.bodySecondary}>Вода: {g.waterMl} мл</Text> : null}
        <Text style={t.bodySecondary}>{g.reason}</Text>
      </View>
    );
  }
  if (p.type === 'planned_event') {
    const e = p.payload;
    const action = e.remove ? 'Удалить' : e.eventId ? 'Изменить' : 'Добавить';
    return (
      <View style={{ gap: spacing.xxs }}>
        <Text style={t.caption}>
          {action} · {EVENT_KINDS[e.kind] ?? e.kind}
        </Text>
        <Text style={[t.bodyStrong, e.remove && { textDecorationLine: 'line-through' }]}>
          {e.title}
        </Text>
        <Text style={t.bodySecondary}>
          {dateFmt.format(new Date(`${e.localDate}T12:00:00`))}
          {e.localTime ? `, ${e.localTime}` : ', весь день'}
          {e.durationMin ? ` · ${e.durationMin} мин` : ''}
          {e.remindBeforeMin !== null && !e.remove
            ? ` · напомнить за ${e.remindBeforeMin} мин`
            : ''}
        </Text>
        {e.notes ? <Text style={t.caption}>{e.notes}</Text> : null}
        {e.reason ? <Text style={t.bodySecondary}>{e.reason}</Text> : null}
      </View>
    );
  }
  return (
    <View style={{ gap: spacing.xxs }}>
      <Text style={t.caption}>
        {MEMORY_CATEGORY_LABELS[p.payload.category] ?? p.payload.category}
      </Text>
      <Text style={t.body}>{p.payload.content}</Text>
    </View>
  );
}

/** Предложение ИИ. Ничего не меняется, пока пользователь не нажмёт «Применить». */
export function ProposalCard({
  proposal,
  onAccept,
  onReject,
}: {
  proposal: Proposal;
  onAccept: () => Promise<void>;
  onReject: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const status = proposal.status ?? 'pending';
  const run = (kind: 'accept' | 'reject', fn: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    fn()
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Не удалось'))
      .finally(() => setBusy(null));
  };
  return (
    <View style={styles.card} accessibilityLabel={TITLES[proposal.type]}>
      <Text style={t.label}>{TITLES[proposal.type].toUpperCase()}</Text>
      <Details p={proposal} />
      {status === 'pending' ? (
        <Row>
          <Button
            compact
            label="Применить"
            loading={busy === 'accept'}
            disabled={busy !== null}
            onPress={() => run('accept', onAccept)}
          />
          <Button
            compact
            kind="ghost"
            label="Отклонить"
            loading={busy === 'reject'}
            disabled={busy !== null}
            onPress={() => run('reject', onReject)}
          />
        </Row>
      ) : (
        <Text
          style={[
            t.caption,
            { color: status === 'accepted' ? colors.success : colors.textSecondary },
          ]}
        >
          {STATUS_TEXT[status]}
        </Text>
      )}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surfaceSecondary,
  },
});
