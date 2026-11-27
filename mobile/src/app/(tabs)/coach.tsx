import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { Markdown } from '@/components/Markdown';
import { streamChat, type ChatMessage } from '@/lib/api';
import { kvGet, kvSet } from '@/lib/db';
import { useApp } from '@/store/AppStore';
import { colors, font, radius, spacing } from '@/theme';

const QUICK_PROMPTS = [
  'Что съесть на ужин под мой остаток БЖУ?',
  'Составь сплит на набор массы',
  'Замени упражнение (дискомфорт в суставе)',
  'Оцени мой прогресс за месяц',
];

interface Msg extends ChatMessage {
  id: string;
  error?: boolean;
}

const WELCOME: Msg = {
  id: 'welcome',
  role: 'assistant',
  content:
    'Привет! Я твой ИИ-тренер. Вижу твой профиль, остаток **КБЖУ** на сегодня и последние тренировки — спрашивай про питание, технику или программу 💪',
};

export default function CoachScreen() {
  const { coachContext } = useApp();
  const params = useLocalSearchParams<{ prompt?: string }>();
  const [messages, setMessages] = useState<Msg[]>(() => kvGet<Msg[]>('chat_history', []));
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<FlatList<Msg>>(null);
  const handledPrompt = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!streaming) kvSet('chat_history', messages.slice(-60));
  }, [messages, streaming]);

  useEffect(() => {
    if (params.prompt && params.prompt !== handledPrompt.current) {
      handledPrompt.current = params.prompt;
      void send(params.prompt);
      router.setParams({ prompt: undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.prompt]);

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || streaming) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setInput('');

    const userMsg: Msg = { id: `u${Date.now()}`, role: 'user', content };
    const botId = `a${Date.now()}`;
    const history = [...messages.filter((m) => !m.error), userMsg];
    setMessages([...history, { id: botId, role: 'assistant', content: '' }]);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await streamChat(
        history.map(({ role, content: c }) => ({ role, content: c })),
        coachContext(),
        (delta) => setMessages((ms) => ms.map((m) => (m.id === botId ? { ...m, content: m.content + delta } : m))),
        controller.signal,
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (e) {
      if (!controller.signal.aborted) {
        const text = e instanceof Error ? e.message : 'Ошибка сети';
        setMessages((ms) =>
          ms.map((m) => (m.id === botId ? { ...m, content: m.content || `⚠️ ${text}`, error: !m.content } : m)),
        );
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
    }
  };

  const data = messages.length ? messages : [WELCOME];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: spacing.lg, paddingBottom: spacing.sm, gap: spacing.md }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="sparkles" size={20} color={colors.accentText} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={font.h2}>ИИ-Тренер</Text>
          <Text style={font.caption}>{streaming ? 'печатает…' : 'Gemini · знает твой профиль'}</Text>
        </View>
        {messages.length ? (
          <Pressable onPress={() => setMessages([])} hitSlop={10} disabled={streaming}>
            <Ionicons name="trash-outline" size={22} color={colors.textSecondary} />
          </Pressable>
        ) : null}
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <FlatList
          ref={listRef}
          data={data}
          keyExtractor={(m) => m.id}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}
          onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
          renderItem={({ item }) => {
            const mine = item.role === 'user';
            return (
              <View
                style={{
                  alignSelf: mine ? 'flex-end' : 'flex-start',
                  maxWidth: '88%',
                  backgroundColor: mine ? colors.accent : colors.card,
                  borderColor: item.error ? colors.danger : colors.cardBorder,
                  borderWidth: mine ? 0 : 1,
                  borderRadius: radius.card,
                  borderBottomRightRadius: mine ? 4 : radius.card,
                  borderBottomLeftRadius: mine ? radius.card : 4,
                  padding: spacing.md,
                }}
              >
                {mine ? (
                  <Text style={[font.body, { color: colors.accentText, fontWeight: '600' }]}>{item.content}</Text>
                ) : item.content ? (
                  <Markdown text={item.content} />
                ) : (
                  <ActivityIndicator color={colors.accent} />
                )}
              </View>
            );
          }}
        />

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ gap: spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm }}
          style={{ flexGrow: 0 }}
        >
          {QUICK_PROMPTS.map((p) => (
            <Pressable
              key={p}
              onPress={() => void send(p)}
              disabled={streaming}
              style={{
                borderColor: colors.accent,
                borderWidth: 1,
                borderRadius: 999,
                paddingHorizontal: 12,
                paddingVertical: 8,
                opacity: streaming ? 0.4 : 1,
              }}
            >
              <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 13 }}>{p}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, padding: spacing.lg, paddingTop: 0 }}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Спроси тренера…"
            placeholderTextColor={colors.textSecondary}
            multiline
            style={{
              flex: 1,
              maxHeight: 120,
              backgroundColor: colors.card,
              borderColor: colors.cardBorder,
              borderWidth: 1,
              borderRadius: 22,
              color: colors.text,
              fontSize: 15,
              paddingHorizontal: 16,
              paddingTop: 12,
              paddingBottom: 12,
            }}
          />
          <Pressable
            onPress={() => (streaming ? abortRef.current?.abort() : void send(input))}
            style={{
              width: 46,
              height: 46,
              borderRadius: 23,
              backgroundColor: streaming || input.trim() ? colors.accent : colors.elevated,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name={streaming ? 'stop' : 'arrow-up'} size={22} color={streaming || input.trim() ? colors.accentText : colors.textSecondary} />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
