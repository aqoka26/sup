import { toLocalDate } from '@volt/calculations';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as LocalAuthentication from 'expo-local-authentication';
import { useEffect, useState } from 'react';
import { Alert, Image, Pressable, Text, View, type LayoutChangeEvent } from 'react-native';
import { describeError } from '../../src/core/api/client';
import { listMeasurementsSince } from '../../src/core/progress/measurements';
import { expoPhotoFiles } from '../../src/core/progress/photo-files';
import {
  addPhoto,
  beforeAfter,
  deleteAllPhotos,
  deletePhoto,
  disablePhotoCloud,
  downloadPhoto,
  enablePhotoCloud,
  isPhotoCloudEnabled,
  listPhotos,
  PHOTO_LOCK_KEY,
  syncPhotos,
  type BodyPhoto,
  type PhotoPose,
} from '../../src/core/progress/photos';
import { getSetting, setSetting } from '../../src/core/training/workout';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { AmountSlider } from '../../src/ui/AmountSlider';
import { Button, Card, Chips, ErrorText, Row, Screen } from '../../src/ui/components';
import { fmt, options, POSE_LABELS } from '../../src/ui/labels';
import { colors, radii, spacing, t } from '../../src/ui/theme';

const MAX_SIDE = 1600;
const dateFmt = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const d = (s: string) => dateFmt.format(new Date(`${s}T12:00:00Z`));

/** Сжатие до JPEG ≤ 1600 px по длинной стороне: меньше места на телефоне и в облаке. */
async function normalize(asset: ImagePicker.ImagePickerAsset): Promise<string> {
  const ctx = ImageManipulator.manipulate(asset.uri);
  const long = Math.max(asset.width, asset.height);
  if (long > MAX_SIDE) {
    ctx.resize(asset.width >= asset.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  }
  const img = await ctx.renderAsync();
  const out = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
  return out.uri;
}

export default function Photos() {
  const account = useAccount();
  const [unlocked, setUnlocked] = useState<boolean | null>(null);
  const [pose, setPose] = useState<PhotoPose>('front');
  const [mode, setMode] = useState<'grid' | 'compare'>('grid');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { data } = useLiveQuery(
    async (db) => ({
      photos: await listPhotos(db),
      cloud: await isPhotoCloudEnabled(db),
      lock: (await getSetting(db, PHOTO_LOCK_KEY)) === '1',
    }),
    [],
  );

  const unlock = async () => {
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Фото прогресса',
      cancelLabel: 'Отмена',
    });
    setUnlocked(r.success);
  };

  useEffect(() => {
    if (!data) return;
    if (!data.lock) setUnlocked(true);
    else if (unlocked === null) void unlock();
  }, [data?.lock]);

  const notify = () => account.store.bus.emit('local');

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
      notify();
    }
  };

  const add = (source: 'camera' | 'library') =>
    run(async () => {
      const perm =
        source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : { granted: true }; // системный выбор фото на Android 13+ не требует разрешения
      if (!perm.granted)
        throw new Error('Нет доступа к камере — разреши его в настройках телефона');
      const opts: ImagePicker.ImagePickerOptions = {
        mediaTypes: ['images'],
        quality: 1,
        exif: false,
      };
      const res =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync(opts)
          : await ImagePicker.launchImageLibraryAsync(opts);
      if (res.canceled || !res.assets[0]) return;
      const uri = await normalize(res.assets[0]);
      const today = toLocalDate(new Date(), account.actions.timeZone);
      const weights = await listMeasurementsSince(account.db, today);
      const w = [...weights].reverse().find((m) => m.values.some((v) => v.metric === 'weight'));
      const kg = w?.values.find((v) => v.metric === 'weight');
      await addPhoto(account.db, expoPhotoFiles, account.actions.newId, {
        sourceUri: uri,
        pose,
        takenAt: new Date(),
        timeZone: account.actions.timeZone,
        weightKg: kg ? (kg.unit === 'lb' ? Math.round(kg.value * 4.5359237) / 10 : kg.value) : null,
      });
      if (data?.cloud) await syncPhotos(account.db, expoPhotoFiles, account.api);
    });

  const remove = (p: BodyPhoto) =>
    Alert.alert(
      'Удалить фото?',
      p.cloudStatus === 'local'
        ? 'Фото будет удалено с телефона.'
        : 'Фото будет удалено с телефона и из облака.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить',
          style: 'destructive',
          onPress: () => void run(() => deletePhoto(account.db, expoPhotoFiles, account.api, p.id)),
        },
      ],
    );

  const removeAll = () =>
    Alert.alert(
      'Удалить все фото?',
      'Все фото прогресса будут удалены с телефона и из облака без возможности восстановления.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить всё',
          style: 'destructive',
          onPress: () =>
            void run(async () => {
              const n = await deleteAllPhotos(account.db, expoPhotoFiles, account.api);
              setNotice(`Удалено фото: ${n}`);
            }),
        },
      ],
    );

  const toggleCloud = () =>
    data?.cloud
      ? Alert.alert(
          'Отключить облачную копию?',
          'Фото останутся на этом телефоне, копии в облаке будут удалены.',
          [
            { text: 'Отмена', style: 'cancel' },
            {
              text: 'Отключить',
              style: 'destructive',
              onPress: () => void run(() => disablePhotoCloud(account.db, account.api)),
            },
          ],
        )
      : Alert.alert(
          'Включить облачную копию фото?',
          'Фото будут загружены на сервер VOLT FIT в закрытое хранилище, доступное только твоему аккаунту, чтобы их можно было открыть на другом телефоне. Отключить и удалить копии можно в любой момент.',
          [
            { text: 'Отмена', style: 'cancel' },
            {
              text: 'Включить',
              onPress: () =>
                void run(async () => {
                  await enablePhotoCloud(account.db);
                  const r = await syncPhotos(account.db, expoPhotoFiles, account.api);
                  setNotice(
                    `Загружено: ${r.uploaded}${r.failed ? `, не удалось: ${r.failed}` : ''}`,
                  );
                }),
            },
          ],
        );

  const toggleLock = () =>
    run(async () => {
      if (data?.lock) {
        const r = await LocalAuthentication.authenticateAsync({
          promptMessage: 'Отключить защиту фото',
        });
        if (r.success) await setSetting(account.db, PHOTO_LOCK_KEY, null);
        return;
      }
      if (
        !(await LocalAuthentication.hasHardwareAsync()) ||
        !(await LocalAuthentication.isEnrolledAsync())
      ) {
        throw new Error('На телефоне не настроены отпечаток или распознавание лица');
      }
      const r = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Включить защиту фото',
      });
      if (r.success) await setSetting(account.db, PHOTO_LOCK_KEY, '1');
    });

  if (unlocked !== true) {
    return (
      <Screen edges={['bottom']}>
        <Card title="Фото защищены">
          <Text style={t.bodySecondary}>
            Подтверди вход отпечатком пальца или распознаванием лица.
          </Text>
          <Button label="Открыть" onPress={() => void unlock()} />
        </Card>
      </Screen>
    );
  }

  const own = (data?.photos ?? []).filter((p) => p.pose === pose);
  const pair = beforeAfter(data?.photos ?? [], pose);

  return (
    <Screen edges={['bottom']}>
      <Chips options={options(POSE_LABELS)} value={pose} onChange={setPose} />
      <Row style={{ gap: spacing.sm, flexWrap: 'wrap' }}>
        <Button
          compact
          label="Сфотографировать"
          loading={busy}
          onPress={() => void add('camera')}
        />
        <Button
          compact
          kind="secondary"
          label="Из галереи"
          disabled={busy}
          onPress={() => void add('library')}
        />
        <Button
          compact
          kind="ghost"
          label={mode === 'grid' ? 'Сравнить до/после' : 'Все фото'}
          disabled={!pair && mode === 'grid'}
          onPress={() => setMode(mode === 'grid' ? 'compare' : 'grid')}
        />
      </Row>
      <ErrorText>{error}</ErrorText>
      {notice ? <Text style={[t.caption, { color: colors.success }]}>{notice}</Text> : null}

      {mode === 'compare' && pair ? (
        <Compare
          before={pair[0]}
          after={pair[1]}
          onDownload={(id) =>
            void run(
              async () => void (await downloadPhoto(account.db, expoPhotoFiles, account.api, id)),
            )
          }
        />
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
          {own.length === 0 ? (
            <Text style={t.bodySecondary}>Фото «{POSE_LABELS[pose].toLowerCase()}» пока нет</Text>
          ) : null}
          {own.map((p) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityLabel={`Фото ${POSE_LABELS[p.pose]} от ${d(p.localDate)}. Нажми и удерживай, чтобы удалить`}
              onLongPress={() => remove(p)}
              onPress={() =>
                p.fileUri
                  ? undefined
                  : void run(
                      async () =>
                        void (await downloadPhoto(account.db, expoPhotoFiles, account.api, p.id)),
                    )
              }
              style={{ width: '31%', gap: 2 }}
            >
              {p.fileUri ? (
                <Image
                  source={{ uri: p.fileUri }}
                  style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: radii.sm }}
                />
              ) : (
                <View
                  style={{
                    width: '100%',
                    aspectRatio: 3 / 4,
                    borderRadius: radii.sm,
                    backgroundColor: colors.surfaceSecondary,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={t.caption}>В облаке · нажми, чтобы скачать</Text>
                </View>
              )}
              <Text style={t.caption}>
                {d(p.localDate)}
                {p.weightKg ? ` · ${fmt(p.weightKg)} кг` : ''}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <Text style={t.caption}>
        Удерживай фото, чтобы удалить его. Приложение не оценивает по фото процент жира или
        здоровье.
      </Text>

      <Card title="Приватность">
        <Text style={t.bodySecondary}>
          {data?.cloud
            ? 'Облачная копия включена: фото доступны только твоему аккаунту.'
            : 'Фото хранятся только на этом телефоне в закрытой папке приложения.'}
        </Text>
        <Button
          kind="secondary"
          label={data?.cloud ? 'Отключить облачную копию' : 'Включить облачную копию'}
          disabled={busy}
          onPress={toggleCloud}
        />
        <Button
          kind="secondary"
          label={data?.lock ? 'Отключить защиту отпечатком' : 'Защитить отпечатком или лицом'}
          disabled={busy}
          onPress={() => void toggleLock()}
        />
        {data?.photos.length ? (
          <Button kind="danger" label="Удалить все фото" disabled={busy} onPress={removeAll} />
        ) : null}
      </Card>
    </Screen>
  );
}

/** Сравнение: ползунок «шторка» и наложение с прозрачностью для совмещения силуэтов. */
function Compare({
  before,
  after,
  onDownload,
}: {
  before: BodyPhoto;
  after: BodyPhoto;
  onDownload: (id: string) => void;
}) {
  const [view, setView] = useState<'slider' | 'overlay' | 'side'>('slider');
  const [pos, setPos] = useState(50);
  const [w, setW] = useState(0);
  const missing = [before, after].find((p) => !p.fileUri);
  if (missing) {
    return (
      <Button
        kind="secondary"
        label="Скачать фото из облака для сравнения"
        onPress={() => onDownload(missing.id)}
      />
    );
  }
  const img = { width: w, aspectRatio: 3 / 4 } as const;
  const caption = (p: BodyPhoto) =>
    `${d(p.localDate)}${p.weightKg ? ` · ${fmt(p.weightKg)} кг` : ''}`;
  const delta = before.weightKg && after.weightKg ? after.weightKg - before.weightKg : null;
  return (
    <View style={{ gap: spacing.sm }}>
      <Chips
        options={[
          { value: 'slider', label: 'Шторка' },
          { value: 'overlay', label: 'Наложение' },
          { value: 'side', label: 'Рядом' },
        ]}
        value={view}
        onChange={setView}
      />
      {view === 'side' ? (
        <Row style={{ gap: spacing.xs }}>
          {[before, after].map((p) => (
            <View key={p.id} style={{ flex: 1, gap: 2 }}>
              <Image
                source={{ uri: p.fileUri! }}
                style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: radii.sm }}
              />
              <Text style={t.caption}>{caption(p)}</Text>
            </View>
          ))}
        </Row>
      ) : (
        <View
          onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)}
          style={{ width: '100%', aspectRatio: 3 / 4, borderRadius: radii.md, overflow: 'hidden' }}
        >
          {w > 0 ? (
            <>
              <Image source={{ uri: after.fileUri! }} style={[img, { position: 'absolute' }]} />
              {view === 'slider' ? (
                <View
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    bottom: 0,
                    width: (w * pos) / 100,
                    overflow: 'hidden',
                  }}
                >
                  <Image source={{ uri: before.fileUri! }} style={img} />
                </View>
              ) : (
                <Image
                  source={{ uri: before.fileUri! }}
                  style={[img, { position: 'absolute', opacity: pos / 100 }]}
                />
              )}
              {view === 'slider' ? (
                <View
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: (w * pos) / 100 - 1,
                    width: 2,
                    backgroundColor: colors.primary,
                  }}
                />
              ) : null}
            </>
          ) : null}
        </View>
      )}
      {view !== 'side' ? (
        <AmountSlider
          value={pos}
          max={100}
          step={1}
          onChange={setPos}
          label={view === 'slider' ? 'Положение шторки' : 'Прозрачность фото «до»'}
        />
      ) : null}
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={t.caption}>До: {caption(before)}</Text>
        <Text style={t.caption}>После: {caption(after)}</Text>
      </Row>
      {delta !== null ? (
        <Text style={t.body}>
          Изменение веса: {delta > 0 ? '+' : ''}
          {fmt(delta)} кг
        </Text>
      ) : null}
    </View>
  );
}
