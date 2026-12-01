import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { describeError } from '../../src/core/api/client';
import {
  cancelTechniqueJob,
  CONFIDENCE_LABEL,
  isFinished,
  listTechniqueJobs,
  MAX_VIDEO_BYTES,
  MAX_VIDEO_SEC,
  pollTechniqueJob,
  POLL_INTERVAL_MS,
  QUALITY_LABEL,
  SEVERITY_LABEL,
  startTechniqueJob,
  videoMime,
  type TechniqueJob,
} from '../../src/core/ai/technique';
import { getExercise, searchExercises, type CachedExercise } from '../../src/core/training/catalog';
import { useAccount } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, Field, Row, Screen } from '../../src/ui/components';
import { colors, radii, spacing, t } from '../../src/ui/theme';

interface Clip {
  uri: string;
  mime: string;
  /** Записано в приложении (временный файл) — удаляем после отправки. */
  temporary: boolean;
}

const dateFmt = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

function deleteTemp(clip: Clip | null) {
  if (!clip?.temporary) return;
  try {
    const f = new File(clip.uri);
    if (f.exists) f.delete();
  } catch {
    // временная папка очищается системой
  }
}

/** Разбор техники по видео: подсказки по съёмке, выбор упражнения, запись, анализ, история. */
export default function Technique() {
  const account = useAccount();
  const params = useLocalSearchParams<{ exerciseId?: string }>();
  const [exercise, setExercise] = useState<CachedExercise | null>(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<CachedExercise[]>([]);
  const [clip, setClip] = useState<Clip | null>(null);
  const [recording, setRecording] = useState<'off' | 'preview' | 'rec'>('off');
  const [job, setJob] = useState<TechniqueJob | null>(null);
  const [history, setHistory] = useState<TechniqueJob[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const polling = useRef(false);

  useEffect(() => {
    if (params.exerciseId)
      void getExercise(account.db, params.exerciseId).then((e) => e && setExercise(e));
  }, [params.exerciseId, account.db]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return setFound([]);
    let live = true;
    void searchExercises(account.db, { query: q }).then((r) => live && setFound(r.slice(0, 6)));
    return () => {
      live = false;
    };
  }, [query, account.db]);

  const loadHistory = useCallback(() => {
    void listTechniqueJobs(account.api).then(setHistory, () => undefined);
  }, [account.api]);
  useEffect(loadHistory, [loadHistory]);

  // Опрос статуса, пока задача не завершена; каждый опрос продвигает её на сервере.
  useEffect(() => {
    if (!job || isFinished(job) || polling.current) return;
    polling.current = true;
    const timer = setTimeout(() => {
      pollTechniqueJob(account.api, job.id)
        .then((j) => {
          setJob(j);
          if (isFinished(j)) loadHistory();
        })
        .catch((e: unknown) => {
          // Сеть пропала — показываем ошибку и продолжаем опрос: задача на сервере жива.
          setError(describeError(e));
          setJob((cur) => (cur ? { ...cur } : cur));
        })
        .finally(() => {
          polling.current = false;
        });
    }, POLL_INTERVAL_MS);
    return () => {
      clearTimeout(timer);
      polling.current = false;
    };
  }, [job, account.api, loadHistory]);

  const startCamera = async () => {
    setError(null);
    const p = permission?.granted ? permission : await requestPermission();
    if (!p.granted) return setError('Нужен доступ к камере. Его можно дать в настройках Android.');
    setRecording('preview');
  };

  const record = async () => {
    if (!camera.current) return;
    setRecording('rec');
    try {
      const out = await camera.current.recordAsync({
        maxDuration: MAX_VIDEO_SEC,
        maxFileSize: MAX_VIDEO_BYTES,
      });
      if (out?.uri) {
        deleteTemp(clip);
        setClip({ uri: out.uri, mime: videoMime(out.uri), temporary: true });
      }
    } catch (e) {
      setError(describeError(e));
    } finally {
      setRecording('off');
    }
  };

  const pick = async () => {
    setError(null);
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      videoMaxDuration: MAX_VIDEO_SEC,
    });
    const a = r.assets?.[0];
    if (r.canceled || !a) return;
    if (a.duration && a.duration > (MAX_VIDEO_SEC + 1) * 1000)
      return setError(`Видео длиннее ${MAX_VIDEO_SEC} секунд. Обрежь его или сними в приложении.`);
    if (a.fileSize && a.fileSize > MAX_VIDEO_BYTES)
      return setError('Видео больше 30 МБ. Сними его в приложении: там оно сразу сжимается.');
    deleteTemp(clip);
    setClip({ uri: a.uri, mime: videoMime(a.uri, a.mimeType), temporary: false });
  };

  const send = async () => {
    if (!clip) return;
    setBusy(true);
    setError(null);
    try {
      const bytes = await new File(clip.uri).bytes();
      if (bytes.byteLength > MAX_VIDEO_BYTES)
        throw new Error('Видео больше 30 МБ. Сними покороче или в приложении.');
      const j = await startTechniqueJob(account.api, bytes, clip.mime, {
        exerciseId: exercise?.id ?? null,
        note: null,
      });
      setJob(j);
      deleteTemp(clip);
      setClip(null);
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (!job) return;
    try {
      setJob(await cancelTechniqueJob(account.api, job.id));
      loadHistory();
    } catch (e) {
      setError(describeError(e));
    }
  };

  if (recording !== 'off')
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <CameraView
          ref={camera}
          style={{ flex: 1 }}
          mode="video"
          videoQuality="480p"
          mute
          facing="back"
        />
        <View style={styles.cameraBar}>
          <Text style={[t.caption, { color: colors.textPrimary }]}>
            {recording === 'rec'
              ? `Идёт запись, до ${MAX_VIDEO_SEC} с`
              : 'Всё тело в кадре, телефон неподвижно, 2–3 повторения'}
          </Text>
          <Row>
            {recording === 'rec' ? (
              <Button label="Стоп" onPress={() => camera.current?.stopRecording()} />
            ) : (
              <>
                <Button label="Начать запись" onPress={() => void record()} />
                <Button kind="ghost" label="Отмена" onPress={() => setRecording('off')} />
              </>
            )}
          </Row>
        </View>
      </View>
    );

  const active = job && !isFinished(job);
  return (
    <Screen edges={['bottom']}>
      <Card title="Как снять">
        <Text style={t.body}>
          • Сбоку или под углом 45°, телефон на уровне пояса, в 2–3 метрах.
        </Text>
        <Text style={t.body}>• Всё тело и снаряд в кадре на всей амплитуде.</Text>
        <Text style={t.body}>• Свет спереди или сбоку, без окна за спиной. 2–3 повторения.</Text>
        <Text style={t.caption}>
          Разбор — наблюдения по видео, а не медицинская оценка. При боли прекрати упражнение и
          обратись к специалисту. Видео не хранится: после анализа оно удаляется.
        </Text>
      </Card>

      <Text style={t.label}>УПРАЖНЕНИЕ (НЕОБЯЗАТЕЛЬНО)</Text>
      {exercise ? (
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={[t.bodyStrong, { flex: 1 }]}>{exercise.nameRu}</Text>
          <Button compact kind="ghost" label="Сменить" onPress={() => setExercise(null)} />
        </Row>
      ) : (
        <>
          <Field label="Поиск" value={query} onChangeText={setQuery} placeholder="Присед, жим…" />
          {found.map((e) => (
            <Pressable
              key={e.id}
              accessibilityRole="button"
              accessibilityLabel={e.nameRu}
              style={({ pressed }) => [styles.option, pressed && { opacity: 0.7 }]}
              onPress={() => {
                setExercise(e);
                setQuery('');
              }}
            >
              <Text style={t.body}>{e.nameRu}</Text>
            </Pressable>
          ))}
        </>
      )}

      {clip ? <Preview uri={clip.uri} /> : null}
      <Row style={{ flexWrap: 'wrap' }}>
        <Button
          compact
          kind={clip ? 'secondary' : 'primary'}
          label={clip ? 'Переснять' : 'Снять видео'}
          disabled={busy || !!active}
          onPress={() => void startCamera()}
        />
        <Button
          compact
          kind="secondary"
          label="Из галереи"
          disabled={busy || !!active}
          onPress={() => void pick().catch((e: unknown) => setError(describeError(e)))}
        />
      </Row>
      {clip ? (
        <Button
          label="Отправить на разбор"
          loading={busy}
          disabled={!!active}
          onPress={() => void send()}
        />
      ) : null}
      <ErrorText>{error}</ErrorText>

      {job ? (
        active ? (
          <Card title="Анализ">
            <Text style={t.body}>
              {job.stage === 'analyzing'
                ? 'Модель разбирает технику…'
                : 'Видео загружено, Google его обрабатывает…'}
            </Text>
            <Text style={t.caption}>Обычно это 20–60 секунд. Экран можно не закрывать.</Text>
            <Button kind="ghost" label="Отменить" onPress={() => void cancel()} />
          </Card>
        ) : (
          <JobResult job={job} />
        )
      ) : null}

      {history.filter((h) => h.id !== job?.id && h.status === 'succeeded').length ? (
        <Card title="Прошлые разборы">
          {history
            .filter((h) => h.id !== job?.id && h.status === 'succeeded')
            .map((h) => (
              <Pressable
                key={h.id}
                accessibilityRole="button"
                accessibilityLabel={h.result?.exercise ?? 'Разбор'}
                style={({ pressed }) => [styles.option, pressed && { opacity: 0.7 }]}
                onPress={() => setJob(h)}
              >
                <Text style={[t.body, { flex: 1 }]} numberOfLines={1}>
                  {h.result?.exercise ?? h.params.exerciseName ?? 'Упражнение'}
                </Text>
                <Text style={t.caption}>{dateFmt.format(new Date(h.createdAt))}</Text>
              </Pressable>
            ))}
        </Card>
      ) : null}
    </Screen>
  );
}

function Preview({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
  });
  return (
    <VideoView
      player={player}
      style={{ width: '100%', aspectRatio: 9 / 16, maxHeight: 360, borderRadius: radii.card }}
      contentFit="contain"
      nativeControls
    />
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <Card title={title}>
      {items.map((x) => (
        <Text key={x} style={t.body}>
          • {x}
        </Text>
      ))}
    </Card>
  );
}

function JobResult({ job }: { job: TechniqueJob }) {
  if (job.status === 'cancelled')
    return <Text style={t.bodySecondary}>Анализ отменён, лимит не потрачен.</Text>;
  if (job.status === 'failed' || !job.result)
    return <ErrorText>{job.error?.message ?? 'Не удалось проанализировать видео'}</ErrorText>;
  const r = job.result;
  return (
    <>
      <Card title={r.exercise ?? job.params.exerciseName ?? 'Упражнение'}>
        <Text style={t.caption}>
          Качество видео: {QUALITY_LABEL[r.videoQuality.rating]} · уверенность:{' '}
          {CONFIDENCE_LABEL[r.confidence]}
        </Text>
        {r.matchesSelected === false ? (
          <Text style={[t.body, { color: colors.warning }]}>
            Похоже, на видео не «{job.params.exerciseName}». Проверь выбор упражнения.
          </Text>
        ) : null}
        {r.videoQuality.issues.map((x) => (
          <Text key={x} style={t.caption}>
            • {x}
          </Text>
        ))}
      </Card>
      {r.reshootNeeded ? (
        <Card title="Нужно переснять">
          <Text style={t.body}>По этому видео технику оценить нельзя. Что поправить:</Text>
          {r.reshootTips.map((x) => (
            <Text key={x} style={t.body}>
              • {x}
            </Text>
          ))}
        </Card>
      ) : null}
      <List title="Что видно" items={r.observations} />
      {r.possibleErrors.length ? (
        <Card title="Возможные ошибки">
          {r.possibleErrors.map((e) => (
            <View key={e.title} style={{ gap: spacing.xxs }}>
              <Text style={t.bodyStrong}>
                {e.title}
                {e.timestamp ? ` · ${e.timestamp}` : ''}
              </Text>
              <Text style={[t.caption, e.severity === 'major' && { color: colors.warning }]}>
                {SEVERITY_LABEL[e.severity]}
              </Text>
              {e.description ? <Text style={t.bodySecondary}>{e.description}</Text> : null}
            </View>
          ))}
        </Card>
      ) : null}
      <List title="Рекомендации" items={r.recommendations} />
      <List title="Ограничения разбора" items={r.limitations} />
    </>
  );
}

const styles = StyleSheet.create({
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  cameraBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: spacing.md,
    gap: spacing.sm,
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
});
