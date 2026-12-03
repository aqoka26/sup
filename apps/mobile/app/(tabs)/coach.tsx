import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { describeError } from '../../src/core/api/client';
import { CoachApi, type AiStatus, type Conversation } from '../../src/core/ai/coach';
import { useAccount } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, Row, Screen } from '../../src/ui/components';
import { QuickTiles } from '../../src/ui/tiles';
import { VoicePanel } from '../../src/ui/VoicePanel';
import { colors, radii, spacing, t } from '../../src/ui/theme';

const dateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });

/** Вкладка «ИИ-Тренер»: согласие, быстрые вопросы и список диалогов. */
export default function Coach() {
  const account = useAccount();
  const coach = useMemo(() => new CoachApi(account.api), [account.api]);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [chats, setChats] = useState<Conversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const st = await coach.status();
      setStatus(st);
      if (st.reason !== 'guest' && st.consents.ai_processing)
        setChats(await coach.listConversations());
    } catch (e) {
      setError(describeError(e));
    }
  }, [coach]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const openChat = (id: string, prompt?: string) =>
    router.push({ pathname: '/coach/[id]', params: prompt ? { id, prompt } : { id } });

  const consent = async (health: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await coach.setConsent('ai_processing', true);
      if (health) await coach.setConsent('health_data_ai', true);
      await load();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <Row style={{ justifyContent: 'space-between' }}>
      <Text style={t.h1}>ИИ-Тренер</Text>
      {status?.consents.ai_processing ? (
        <Button compact kind="ghost" label="Память" onPress={() => router.push('/coach/memory')} />
      ) : null}
    </Row>
  );

  if (!status)
    return (
      <Screen>
        {header}
        {error ? (
          <Card>
            <ErrorText>{error}</ErrorText>
            <Button kind="secondary" label="Повторить" onPress={() => void load()} />
          </Card>
        ) : (
          <Text style={t.bodySecondary}>Подключаюсь…</Text>
        )}
      </Screen>
    );

  if (status.reason === 'guest')
    return (
      <Screen>
        {header}
        <Card>
          <Text style={t.body}>
            ИИ-тренер работает через сервер, поэтому нужен аккаунт. Создай его в профиле — данные
            гостя перенесутся.
          </Text>
          <Button label="Открыть профиль" onPress={() => router.push('/(tabs)/profile')} />
        </Card>
      </Screen>
    );

  if (!status.consents.ai_processing)
    return (
      <Screen>
        {header}
        <Card title="Перед началом">
          <Text style={t.body}>
            Чтобы отвечать по делу, тренер передаёт модели Google Gemini твой профиль, цель, норму и
            съеденное за день, последние тренировки и, если разрешишь, данные сна и восстановления.
            Фото и видео отправляются, только когда ты сам их прикрепляешь.
          </Text>
          <Text style={t.bodySecondary}>
            Тренер не ставит диагнозов и не заменяет врача. Изменения в дневнике и цели он только
            предлагает — применяешь их ты. Согласие можно отозвать в разделе «Память».
          </Text>
          <Button
            label="Согласен, включая сон и восстановление"
            loading={busy}
            onPress={() => void consent(true)}
          />
          <Button
            kind="secondary"
            label="Согласен, без данных восстановления"
            disabled={busy}
            onPress={() => void consent(false)}
          />
          <ErrorText>{error}</ErrorText>
        </Card>
      </Screen>
    );

  return (
    <Screen>
      {header}
      {!status.available ? (
        <Card>
          <Text style={[t.body, { color: colors.warning }]}>
            {status.reason === 'not_configured'
              ? 'ИИ не настроен на сервере.'
              : 'Сервис ИИ сейчас не отвечает. Можно попробовать позже.'}
          </Text>
        </Card>
      ) : null}
      <Button label="Новый диалог" onPress={() => openChat('new')} />
      <VoicePanel />
      <Text style={t.caption}>
        Запросов сегодня: {status.usage.used} из {status.usage.limit}
      </Text>

      <QuickTiles
        items={[
          {
            icon: 'barbell-outline',
            label: 'Программа',
            onPress: () => router.push('/programs/generate'),
          },
          {
            icon: 'restaurant-outline',
            label: 'Меню',
            onPress: () => router.push('/food/meal-plan'),
          },
          { icon: 'camera-outline', label: 'Фото еды', onPress: () => router.push('/food/photo') },
          {
            icon: 'videocam-outline',
            label: 'Техника по видео',
            onPress: () => router.push('/coach/technique'),
          },
          {
            icon: 'snow-outline',
            label: 'Холодильник',
            onPress: () => router.push('/food/fridge'),
          },
          {
            icon: 'stats-chart-outline',
            label: 'Отчёт',
            onPress: () => router.push('/progress/report'),
          },
          { icon: 'calendar-outline', label: 'Календарь', onPress: () => router.push('/planner') },
          {
            icon: 'bookmark-outline',
            label: 'Память',
            onPress: () => router.push('/coach/memory'),
          },
        ]}
      />
      <Card title="Быстрые вопросы">
        <View style={styles.chips}>
          {status.quickPrompts.map((q) => (
            <Pressable
              key={q}
              accessibilityRole="button"
              accessibilityLabel={q}
              style={({ pressed }) => [styles.chip, pressed && { opacity: 0.7 }]}
              onPress={() => openChat('new', q)}
            >
              <Text style={t.body}>{q}</Text>
            </Pressable>
          ))}
        </View>
      </Card>

      <Card title="Диалоги">
        {chats === null ? (
          <Text style={t.bodySecondary}>Загрузка…</Text>
        ) : chats.length === 0 ? (
          <Text style={t.bodySecondary}>Пока пусто. Задай первый вопрос.</Text>
        ) : (
          chats.map((c) => (
            <Pressable
              key={c.id}
              accessibilityRole="button"
              accessibilityLabel={c.title || 'Без названия'}
              onPress={() => openChat(c.id)}
              style={({ pressed }) => [styles.chat, pressed && { opacity: 0.7 }]}
            >
              <Text style={[t.body, { flex: 1 }]} numberOfLines={1}>
                {c.title || 'Без названия'}
              </Text>
              <Text style={t.caption}>{dateFmt.format(new Date(c.updated_at))}</Text>
            </Pressable>
          ))
        )}
      </Card>
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  chip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.surfaceSecondary,
    minHeight: 44,
    justifyContent: 'center',
  },
  chat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
});
