import { toLocalDate } from '@volt/calculations';
import { CameraView, scanFromURLAsync, useCameraPermissions, type BarcodeType } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { describeError } from '../../src/core/api/client';
import {
  lookupScannedCode,
  lookupTypedBarcode,
  type BarcodeOutcome,
} from '../../src/core/nutrition/barcode';
import { foodKey } from '../../src/core/nutrition/catalog';
import { useAccount } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, Field, Row, Screen } from '../../src/ui/components';
import { colors, radii, spacing, t } from '../../src/ui/theme';

/** Линейные коды продуктов, QR и DataMatrix (в т. ч. GS1 DataMatrix «Честного ЗНАКа»). */
const TYPES: BarcodeType[] = ['ean13', 'ean8', 'upc_a', 'upc_e', 'itf14', 'qr', 'datamatrix'];

export default function Scan() {
  const params = useLocalSearchParams<{ meal?: string; date?: string }>();
  const account = useAccount();
  const date = params.date ?? toLocalDate(new Date(), account.actions.timeZone);
  const meal = params.meal ?? 'meal-breakfast';
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BarcodeOutcome | null>(null);
  const [manual, setManual] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Блокировка повторного считывания: камера продолжает видеть код, пока его не уберут.
  const locked = useRef(false);
  const camera = useRef<CameraView>(null);

  const handle = async (outcome: Promise<BarcodeOutcome>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await outcome;
      setResult(r);
      const found = r.kind === 'found' || r.kind === 'found_marking';
      void Haptics.notificationAsync(
        found ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
      );
      if (r.kind === 'found')
        router.replace({
          pathname: '/food/item',
          params: { key: foodKey(r.item.ref), meal, date, stale: r.stale ? '1' : '0' },
        });
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  const onScanned = ({ data, type }: { data: string; type: string }) => {
    if (locked.current) return;
    locked.current = true;
    void handle(lookupScannedCode(account.db, account.api, data, type));
  };

  const scanPhoto = async () => {
    if (!camera.current) return;
    setError(null);
    try {
      const photo = await camera.current.takePictureAsync({ quality: 0.8, skipProcessing: false });
      const codes = await scanFromURLAsync(photo.uri, TYPES);
      const first = codes[0];
      if (!first) return setError('На фото код не найден. Попробуй ближе и при хорошем освещении.');
      locked.current = true;
      void handle(lookupScannedCode(account.db, account.api, first.data, first.type));
    } catch {
      setError('Распознавание кода с фото недоступно на этом устройстве');
    }
  };

  const again = () => {
    setResult(null);
    setError(null);
    locked.current = false;
  };

  const createProduct = (gtin14: string) =>
    router.replace({ pathname: '/food/product-form', params: { gtin: gtin14 } });

  return (
    <Screen edges={['bottom']}>
      {!permission ? null : permission.granted ? (
        <View style={styles.cameraBox}>
          <CameraView
            ref={camera}
            style={StyleSheet.absoluteFill}
            facing="back"
            autofocus="on"
            enableTorch={torch}
            barcodeScannerSettings={{ barcodeTypes: TYPES }}
            onBarcodeScanned={result || busy ? undefined : onScanned}
          />
          <View pointerEvents="none" style={styles.frame} accessibilityElementsHidden />
        </View>
      ) : (
        <Card title="Нужен доступ к камере">
          <Text style={t.body}>
            Камера используется только для чтения штрихкодов; фото не сохраняются и не отправляются.
          </Text>
          {permission.canAskAgain ? (
            <Button label="Разрешить камеру" onPress={() => void requestPermission()} />
          ) : (
            <Button label="Открыть настройки" onPress={() => void Linking.openSettings()} />
          )}
          <Text style={t.caption}>Без камеры можно ввести цифры штрихкода вручную ниже.</Text>
        </Card>
      )}

      {permission?.granted ? (
        <Row style={{ gap: spacing.sm, flexWrap: 'wrap' }}>
          <Button
            compact
            kind="secondary"
            label={torch ? 'Выключить фонарик' : 'Фонарик'}
            onPress={() => setTorch((v) => !v)}
          />
          <Button
            compact
            kind="secondary"
            label="Распознать по фото"
            onPress={() => void scanPhoto()}
          />
        </Row>
      ) : null}
      {busy ? <Text style={t.bodySecondary}>Ищем товар…</Text> : null}
      <ErrorText>{error}</ErrorText>
      {result ? (
        <Outcome result={result} onAgain={again} onCreate={createProduct} meal={meal} date={date} />
      ) : null}

      <Card title="Ввести код вручную">
        <Field
          label="Цифры штрихкода"
          value={manual}
          onChangeText={setManual}
          keyboardType="number-pad"
          placeholder="8–14 цифр"
        />
        <Button
          kind="secondary"
          label="Найти"
          disabled={manual.replace(/\D/g, '').length < 8 || busy}
          onPress={() => void handle(lookupTypedBarcode(account.db, account.api, manual))}
        />
      </Card>
    </Screen>
  );
}

function Outcome({
  result,
  onAgain,
  onCreate,
  meal,
  date,
}: {
  result: BarcodeOutcome;
  onAgain: () => void;
  onCreate: (gtin14: string) => void;
  meal: string;
  date: string;
}) {
  switch (result.kind) {
    case 'found':
      return null;
    case 'found_marking':
      return (
        <Card title="Маркировка «Честный ЗНАК»">
          <Text style={t.body}>Товар: {result.item.name}</Text>
          <Text style={t.caption}>
            Код маркировки прочитан{result.expiry ? `, годен до ${result.expiry}` : ''}. Подлинность
            через приложение не проверяется.
          </Text>
          <Button
            label="Добавить в дневник"
            onPress={() =>
              router.replace({
                pathname: '/food/item',
                params: { key: foodKey(result.item.ref), meal, date },
              })
            }
          />
          <Button kind="ghost" label="Сканировать снова" onPress={onAgain} />
        </Card>
      );
    case 'not_found':
    case 'marking_not_found':
      return (
        <Card title="Товар не найден">
          <Text style={t.body}>
            Штрихкода {result.gtin14.replace(/^0/, '')} нет в базах. Добавь продукт по этикетке — в
            следующий раз он найдётся сразу.
          </Text>
          <Button label="Создать продукт" onPress={() => onCreate(result.gtin14)} />
          <Button kind="ghost" label="Сканировать снова" onPress={onAgain} />
        </Card>
      );
    case 'unavailable':
      return (
        <Card title={result.offline ? 'Нет сети' : 'База продуктов недоступна'}>
          <Text style={t.body}>
            {result.offline
              ? 'Товара нет на устройстве, а без интернета искать негде. Попробуй позже или добавь продукт вручную.'
              : 'Внешняя база временно не отвечает. Попробуй через минуту или добавь продукт вручную.'}
          </Text>
          <Button label="Создать продукт" onPress={() => onCreate(result.gtin14)} />
          <Button kind="ghost" label="Попробовать снова" onPress={onAgain} />
        </Card>
      );
    case 'invalid':
      return (
        <Card title="Код не распознан">
          <Text style={t.body}>
            {result.reason === 'checksum'
              ? 'Контрольная цифра не сходится — вероятно, код считан с ошибкой.'
              : 'Это не штрихкод товара.'}
          </Text>
          <Button kind="secondary" label="Сканировать снова" onPress={onAgain} />
        </Card>
      );
    case 'url':
      return (
        <Card title="QR-код со ссылкой">
          <Text style={t.body}>
            Ссылка ведёт на сайт {result.host}. Мы не открываем ссылки из QR-кодов автоматически.
          </Text>
          <Button kind="secondary" label="Сканировать снова" onPress={onAgain} />
        </Card>
      );
    case 'text':
      return (
        <Card title="Неподдерживаемый код">
          <Text style={t.body}>Код содержит текст, а не штрихкод товара.</Text>
          <Button kind="secondary" label="Сканировать снова" onPress={onAgain} />
        </Card>
      );
  }
}

const styles = StyleSheet.create({
  cameraBox: {
    height: 320,
    borderRadius: radii.card,
    overflow: 'hidden',
    backgroundColor: colors.surfaceSecondary,
  },
  frame: {
    position: 'absolute',
    left: '12%',
    right: '12%',
    top: '30%',
    bottom: '30%',
    borderWidth: 3,
    borderColor: colors.primary,
    borderRadius: radii.md,
  },
});
