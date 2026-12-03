import * as Clipboard from 'expo-clipboard';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import * as Speech from 'expo-speech';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { describeError } from '../../src/core/api/client';
import {
  acceptProposal,
  CoachApi,
  TOOL_LABELS,
  type ChatMessage,
  type Proposal,
  type StreamEnd,
} from '../../src/core/ai/coach';
import { plainText } from '../../src/core/ai/markdown';
import { useAccount } from '../../src/state/AppProvider';
import { Button, ErrorText } from '../../src/ui/components';
import { Markdown } from '../../src/ui/Markdown';
import { useKeyboardOffset } from '../../src/ui/keyboard';
import { ProposalCard } from '../../src/ui/ProposalCard';
import { colors, radii, spacing, t } from '../../src/ui/theme';

interface UiMessage extends ChatMessage {
  tool?: string | null;
  error?: string | null;
}

const MAX_LEN = 4000;

const SUGGESTIONS = [
  'Что запланировано на эту неделю?',
  'Что съесть после тренировки?',
  'Почему стоит вес?',
  'Как восстановиться к завтра?',
];

export default function CoachChat() {
  const params = useLocalSearchParams<{ id: string; prompt?: string }>();
  const account = useAccount();
  const coach = useMemo(() => new CoachApi(account.api), [account.api]);
  const [conversationId, setConversationId] = useState<string | null>(
    params.id === 'new' ? null : params.id,
  );
  const [title, setTitle] = useState('Новый диалог');
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(params.id !== 'new');
  const [error, setError] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const scroll = useRef<ScrollViewInstance>(null);
  const autoSent = useRef(false);
  const kbOffset = useKeyboardOffset();
  const streaming = abort.current !== null || messages.some((m) => m.status === 'streaming');

  useEffect(() => {
    if (!conversationId || params.id === 'new') return;
    coach
      .messages(conversationId)
      .then((r) => {
        setTitle(r.conversation.title || 'Диалог');
        setMessages(r.items);
      })
      .catch((e: unknown) => setError(describeError(e)))
      .finally(() => setLoading(false));
    // Загружаем один раз при открытии существующего диалога.
  }, []);

  useEffect(
    () => () => {
      abort.current?.abort();
      void Speech.stop();
    },
    [],
  );

  const patch = (id: string, fn: (m: UiMessage) => UiMessage) =>
    setMessages((list) => list.map((m) => (m.id === id ? fn(m) : m)));

  const run = useCallback(
    async (kind: 'send' | 'regenerate', text: string) => {
      setError(null);
      let convId = conversationId;
      try {
        if (!convId) {
          convId = (await coach.createConversation()).id;
          setConversationId(convId);
        }
      } catch (e) {
        setError(describeError(e));
        return;
      }
      const now = new Date().toISOString();
      const userTmp = `u-${now}`;
      const botTmp = `a-${now}`;
      let botId = botTmp;
      let started = false;
      setMessages((list) => {
        const base =
          kind === 'regenerate'
            ? list.slice(0, list.length - (list.at(-1)?.role === 'assistant' ? 1 : 0))
            : [
                ...list,
                {
                  id: userTmp,
                  role: 'user' as const,
                  content: text,
                  status: 'complete' as const,
                  created_at: now,
                  proposals: [],
                },
              ];
        return [
          ...base,
          {
            id: botTmp,
            role: 'assistant',
            content: '',
            status: 'streaming',
            created_at: now,
            proposals: [],
            tool: null,
          },
        ];
      });
      if (kind === 'send') {
        setInput('');
        if (messages.length === 0) setTitle(text.length > 40 ? `${text.slice(0, 40)}…` : text);
      }
      const ctrl = new AbortController();
      abort.current = ctrl;
      const handlers = {
        onMeta: (m: { userMessageId: string; assistantMessageId: string }) => {
          started = true;
          setMessages((list) =>
            list.map((x) =>
              x.id === userTmp
                ? { ...x, id: m.userMessageId }
                : x.id === botTmp
                  ? { ...x, id: m.assistantMessageId }
                  : x,
            ),
          );
          botId = m.assistantMessageId;
        },
        onDelta: (d: string) => patch(botId, (m) => ({ ...m, content: m.content + d, tool: null })),
        onTool: (name: string) =>
          patch(botId, (m) => ({ ...m, tool: TOOL_LABELS[name] ?? 'Работаю с данными' })),
        onProposal: (p: Proposal) =>
          patch(botId, (m) => ({ ...m, proposals: [...m.proposals, p] })),
      };
      let end: StreamEnd;
      try {
        end =
          kind === 'send'
            ? await coach.send(convId, text, handlers, ctrl.signal)
            : await coach.regenerate(convId, handlers, ctrl.signal);
      } catch (e) {
        end = { kind: 'error', code: 'NETWORK', message: describeError(e), retryable: true };
      } finally {
        abort.current = null;
      }
      if (end.kind === 'error' && !started) {
        // Сервер отказал до начала ответа (лимит, сеть): вопрос не сохранён, возвращаем его в поле ввода.
        setMessages((list) => list.filter((m) => m.id !== userTmp && m.id !== botTmp));
        if (kind === 'send') setInput(text);
        setError(end.message);
        return;
      }
      patch(botId, (m) => ({
        ...m,
        tool: null,
        status: end.kind === 'done' ? 'complete' : end.kind === 'stopped' ? 'stopped' : 'error',
        error: end.kind === 'error' ? end.message : null,
      }));
    },
    [coach, conversationId, messages.length],
  );

  useEffect(() => {
    if (params.prompt && !autoSent.current) {
      autoSent.current = true;
      void run('send', params.prompt);
    }
  }, [params.prompt, run]);

  const send = () => {
    const text = input.trim();
    if (!text || streaming) return;
    void run('send', text);
  };

  const speak = (m: UiMessage) => {
    if (speaking === m.id) {
      void Speech.stop();
      setSpeaking(null);
      return;
    }
    void Speech.stop();
    setSpeaking(m.id);
    Speech.speak(plainText(m.content), {
      language: 'ru-RU',
      onDone: () => setSpeaking(null),
      onStopped: () => setSpeaking((s) => (s === m.id ? null : s)),
      onError: () => setSpeaking(null),
    });
  };

  const decide = async (msgId: string, p: Proposal, accept: boolean) => {
    if (accept) await acceptProposal(coach, account.actions, p);
    else await coach.decide(p.id, 'rejected');
    patch(msgId, (m) => ({
      ...m,
      proposals: m.proposals.map((x) =>
        x.id === p.id ? { ...x, status: accept ? 'accepted' : 'rejected' } : x,
      ),
    }));
  };

  const remove = () =>
    Alert.alert('Удалить диалог?', 'Сообщения удалятся с сервера без возможности восстановления.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить',
        style: 'destructive',
        onPress: () => {
          abort.current?.abort();
          const done = () => router.back();
          if (!conversationId) return done();
          coach
            .deleteConversation(conversationId)
            .then(done, (e: unknown) => setError(describeError(e)));
        },
      },
    ]);

  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');

  return (
    <SafeAreaView style={styles.screen} edges={['bottom']}>
      <Stack.Screen
        options={{
          title,
          headerRight: () => <Button compact kind="ghost" label="Удалить" onPress={remove} />,
        }}
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="padding"
        keyboardVerticalOffset={kbOffset}
      >
        <ScrollView
          ref={scroll}
          contentContainerStyle={styles.list}
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
          keyboardShouldPersistTaps="handled"
        >
          {loading ? (
            <ActivityIndicator color={colors.primary} accessibilityLabel="Загрузка" />
          ) : null}
          {!loading && messages.length === 0 ? (
            <View style={styles.empty}>
              <Text style={styles.emptyIcon}>⚡</Text>
              <Text style={[t.h3, { textAlign: 'center' }]}>Чем помочь?</Text>
              <Text style={[t.bodySecondary, { textAlign: 'center' }]}>
                Тренер видит твой профиль, норму, дневник и календарь. Изменения он только
                предлагает, применяешь их ты.
              </Text>
              <View style={styles.suggestions}>
                {SUGGESTIONS.map((q) => (
                  <Pressable
                    key={q}
                    accessibilityRole="button"
                    accessibilityLabel={q}
                    onPress={() => void run('send', q)}
                    style={({ pressed }) => [styles.suggestion, pressed && { opacity: 0.7 }]}
                  >
                    <Text style={t.body}>{q}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
          {messages.map((m) =>
            m.role === 'user' ? (
              <View key={m.id} style={[styles.bubble, styles.user]}>
                <Text selectable style={[t.body, { color: colors.onPrimary }]}>
                  {m.content}
                </Text>
              </View>
            ) : (
              <View key={m.id} style={[styles.bubble, styles.bot]}>
                {m.content ? <Markdown text={m.content} /> : null}
                {m.status === 'streaming' ? (
                  <View style={styles.thinking}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={t.caption}>{m.tool ?? (m.content ? 'Печатает…' : 'Думаю…')}</Text>
                  </View>
                ) : null}
                {m.proposals.map((p) => (
                  <ProposalCard
                    key={p.id}
                    proposal={p}
                    onAccept={() => decide(m.id, p, true)}
                    onReject={() => decide(m.id, p, false)}
                  />
                ))}
                {m.status === 'stopped' ? <Text style={t.caption}>Ответ остановлен</Text> : null}
                {m.status === 'error' ? (
                  <Text style={[t.caption, { color: colors.error }]}>
                    {m.error ?? 'Ответ не завершён из-за ошибки'}
                  </Text>
                ) : null}
                {m.status !== 'streaming' && m.content ? (
                  <View style={styles.actions}>
                    <Action
                      label="Копировать"
                      onPress={() => void Clipboard.setStringAsync(plainText(m.content))}
                    />
                    <Action
                      label={speaking === m.id ? 'Стоп' : 'Озвучить'}
                      onPress={() => speak(m)}
                    />
                    {m.id === lastAssistant?.id && !streaming ? (
                      <Action label="Заново" onPress={() => void run('regenerate', '')} />
                    ) : null}
                  </View>
                ) : m.status === 'error' && m.id === lastAssistant?.id && !streaming ? (
                  <View style={styles.actions}>
                    <Action label="Повторить" onPress={() => void run('regenerate', '')} />
                  </View>
                ) : null}
              </View>
            ),
          )}
          <ErrorText>{error}</ErrorText>
        </ScrollView>
        <View style={styles.inputBar}>
          <View style={styles.inputWrap}>
            <TextInput
              accessibilityLabel="Сообщение тренеру"
              style={styles.input}
              value={input}
              onChangeText={(v) => setInput(v.slice(0, MAX_LEN))}
              placeholder="Сообщение тренеру…"
              placeholderTextColor={colors.disabled}
              multiline
            />
            {streaming ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Остановить ответ"
                onPress={() => abort.current?.abort()}
                style={[styles.sendButton, styles.stopButton]}
              >
                <View style={styles.stopIcon} />
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Отправить"
                accessibilityState={{ disabled: !input.trim() }}
                disabled={!input.trim()}
                onPress={send}
                style={({ pressed }) => [
                  styles.sendButton,
                  !input.trim() && styles.sendDisabled,
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={[styles.sendIcon, !input.trim() && { color: colors.disabled }]}>
                  ↑
                </Text>
              </Pressable>
            )}
          </View>
          <Text style={[t.caption, styles.disclaimer]}>
            Тренер может ошибаться и не заменяет врача
          </Text>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={8}
      style={styles.action}
    >
      <Text style={[t.caption, { color: colors.primary }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { padding: spacing.md, gap: spacing.sm, paddingBottom: spacing.lg, flexGrow: 1 },
  bubble: { borderRadius: radii.cardLarge, padding: spacing.sm, gap: spacing.xs, maxWidth: '100%' },
  user: {
    alignSelf: 'flex-end',
    backgroundColor: colors.primary,
    maxWidth: '85%',
    borderBottomRightRadius: radii.sm,
    paddingHorizontal: spacing.md,
  },
  bot: {
    alignSelf: 'flex-start',
    backgroundColor: colors.card,
    borderBottomLeftRadius: radii.sm,
    maxWidth: '94%',
    paddingHorizontal: spacing.md,
  },
  thinking: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  actions: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xxs },
  action: { minHeight: 32, justifyContent: 'center' },
  empty: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xl,
  },
  emptyIcon: { fontSize: 40, color: colors.primary },
  suggestions: { gap: spacing.xs, alignSelf: 'stretch', marginTop: spacing.sm },
  suggestion: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
  },
  disclaimer: { textAlign: 'center', fontSize: 11, lineHeight: 14 },
  inputBar: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
    paddingBottom: spacing.xxs,
    gap: spacing.xxs,
    backgroundColor: colors.background,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.xs,
    paddingLeft: spacing.md,
    paddingRight: 4,
    paddingVertical: 4,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    backgroundColor: colors.card,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 140,
    color: colors.textPrimary,
    paddingVertical: spacing.xs,
    ...t.body,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendDisabled: { backgroundColor: colors.surfaceSecondary },
  sendIcon: { fontSize: 22, lineHeight: 24, fontWeight: '700', color: colors.onPrimary },
  stopButton: { backgroundColor: colors.surfaceSecondary },
  stopIcon: { width: 14, height: 14, borderRadius: 3, backgroundColor: colors.textPrimary },
});
