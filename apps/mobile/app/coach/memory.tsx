import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Switch, Text, TextInput, View, StyleSheet } from 'react-native';
import { describeError } from '../../src/core/api/client';
import {
  CoachApi,
  MEMORY_CATEGORY_LABELS,
  type AiConsentType,
  type AiStatus,
  type MemoryItem,
} from '../../src/core/ai/coach';
import { useAccount } from '../../src/state/AppProvider';
import { Button, Card, Chips, ErrorText, Row, Screen } from '../../src/ui/components';
import { colors, radii, spacing, t } from '../../src/ui/theme';

const CATEGORY_OPTIONS = Object.entries(MEMORY_CATEGORY_LABELS).map(([value, label]) => ({
  value,
  label,
}));

/** Персональная память тренера и согласия на обработку данных ИИ. */
export default function CoachMemory() {
  const account = useAccount();
  const coach = useMemo(() => new CoachApi(account.api), [account.api]);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState('food_preference');
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [st, mem] = await Promise.all([coach.status(), coach.listMemory()]);
      setStatus(st);
      setItems(mem);
    } catch (e) {
      setError(describeError(e));
    }
  }, [coach]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = (fn: () => Promise<unknown>) => {
    setError(null);
    fn()
      .then(load)
      .catch((e: unknown) => setError(describeError(e)));
  };

  const toggle = (type: AiConsentType, granted: boolean) =>
    act(() => coach.setConsent(type, granted));

  const confirm = (title: string, message: string, onOk: () => void) =>
    Alert.alert(title, message, [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Удалить', style: 'destructive', onPress: onOk },
    ]);

  const consents = status?.consents;
  const switchRow = (type: AiConsentType, label: string, hint: string) => (
    <Row style={{ justifyContent: 'space-between' }}>
      <View style={{ flex: 1, gap: spacing.xxs }}>
        <Text style={t.body}>{label}</Text>
        <Text style={t.caption}>{hint}</Text>
      </View>
      <Switch
        accessibilityLabel={label}
        value={consents?.[type] ?? false}
        onValueChange={(v) => toggle(type, v)}
        trackColor={{ true: colors.primary, false: colors.divider }}
      />
    </Row>
  );

  return (
    <Screen edges={['bottom']}>
      <Card title="Согласия">
        {switchRow('ai_processing', 'Обработка данных ИИ', 'Без согласия тренер не работает')}
        {switchRow(
          'health_data_ai',
          'Сон и восстановление',
          'Передавать модели данные сна, пульса и самочувствия',
        )}
        {switchRow('ai_memory', 'Персональная память', 'Тренер учитывает сохранённые факты о тебе')}
      </Card>

      <Card title="Что помнит тренер">
        <Text style={t.caption}>
          Факт сохраняется только после твоего подтверждения. Удалённое стирается с сервера
          полностью.
        </Text>
        {items.length === 0 ? <Text style={t.bodySecondary}>Память пуста.</Text> : null}
        {items.map((m) => (
          <View key={m.id} style={styles.item}>
            <Text style={t.caption}>{MEMORY_CATEGORY_LABELS[m.category] ?? m.category}</Text>
            {editing?.id === m.id ? (
              <>
                <TextInput
                  accessibilityLabel="Текст факта"
                  style={styles.input}
                  value={editing.text}
                  onChangeText={(text) => setEditing({ id: m.id, text: text.slice(0, 500) })}
                  multiline
                />
                <Row>
                  <Button
                    compact
                    label="Сохранить"
                    disabled={!editing.text.trim()}
                    onPress={() => {
                      const text = editing.text.trim();
                      setEditing(null);
                      act(() => coach.editMemory(m.id, text));
                    }}
                  />
                  <Button compact kind="ghost" label="Отмена" onPress={() => setEditing(null)} />
                </Row>
              </>
            ) : (
              <>
                <Text style={t.body}>{m.content}</Text>
                <Row>
                  <Button
                    compact
                    kind="ghost"
                    label="Изменить"
                    onPress={() => setEditing({ id: m.id, text: m.content })}
                  />
                  <Button
                    compact
                    kind="danger"
                    label="Удалить"
                    onPress={() =>
                      confirm('Удалить факт?', m.content, () => act(() => coach.deleteMemory(m.id)))
                    }
                  />
                </Row>
              </>
            )}
          </View>
        ))}
        {items.length > 0 ? (
          <Button
            kind="danger"
            label="Очистить память"
            onPress={() =>
              confirm('Очистить всю память?', 'Все факты будут удалены.', () =>
                act(() => coach.deleteAllMemory()),
              )
            }
          />
        ) : null}
      </Card>

      <Card title="Добавить вручную">
        <Chips options={CATEGORY_OPTIONS} value={category} onChange={setCategory} />
        <TextInput
          accessibilityLabel="Новый факт"
          style={styles.input}
          value={draft}
          onChangeText={(v) => setDraft(v.slice(0, 500))}
          placeholder="Например: не ем рыбу"
          placeholderTextColor={colors.disabled}
          multiline
        />
        <Button
          label="Сохранить"
          disabled={!draft.trim()}
          onPress={() => {
            const text = draft.trim();
            setDraft('');
            act(() => coach.addMemory(category, text));
          }}
        />
      </Card>

      <Card title="История диалогов">
        <Button
          kind="danger"
          label="Удалить все диалоги"
          onPress={() =>
            confirm('Удалить все диалоги?', 'Переписка с тренером удалится с сервера.', () =>
              act(async () => {
                await coach.deleteAllConversations();
                router.back();
              }),
            )
          }
        />
      </Card>
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  item: {
    gap: spacing.xxs,
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  input: {
    minHeight: 44,
    color: colors.textPrimary,
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radii.md,
    padding: spacing.sm,
  },
});
