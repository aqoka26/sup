import React, { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '@/components/ui';
import { parseScannedCode, type ParsedCode } from '@/lib/barcode';
import { lookupProduct } from '@/lib/api';
import { encodeDraft, perHundredFromPortion } from '@/lib/foodDraft';
import { pickImage, recognizeFood } from '@/lib/photo';
import { useApp } from '@/store/AppStore';
import { colors, font, radius, spacing } from '@/theme';

type Status =
  | { kind: 'scanning' }
  | { kind: 'loading'; text: string }
  | { kind: 'not_found'; code: ParsedCode }
  | { kind: 'error'; text: string };

const SOURCE_LABEL: Record<string, string> = {
  ean: 'Штрих-код EAN',
  upc: 'Штрих-код UPC',
  chestny_znak: 'Честный ЗНАК (DataMatrix)',
  gs1_link: 'QR GS1 Digital Link',
};

export default function ScannerScreen() {
  const [permission, requestPermission] = useCameraPermissions();
  const [status, setStatus] = useState<Status>({ kind: 'scanning' });
  const [torch, setTorch] = useState(false);
  const camera = useRef<CameraView>(null);
  const locked = useRef(false);
  const { coachContext } = useApp();

  useFocusEffect(
    React.useCallback(() => {
      locked.current = false;
      setStatus({ kind: 'scanning' });
    }, []),
  );

  const onScanned = async (res: BarcodeScanningResult) => {
    if (locked.current) return;
    locked.current = true;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const code = parseScannedCode(res.data, res.type);

    if (code.kind !== 'product') {
      // QR on a dish / receipt / menu → offer the AI photo fallback.
      setStatus({ kind: 'not_found', code });
      return;
    }
    setStatus({ kind: 'loading', text: `Ищу ${code.ean} в Open Food Facts…` });
    try {
      const p = await lookupProduct(code.ean);
      if (!p) {
        setStatus({ kind: 'not_found', code });
        return;
      }
      router.replace({
        pathname: '/add-food',
        params: {
          draft: encodeDraft({
            name: p.name,
            brand: p.brand,
            barcode: p.barcode,
            imageUrl: p.image_url,
            per100g: p.per100g,
            defaultGrams: p.serving_grams ?? 100,
            source: 'openfoodfacts',
          }),
        },
      });
    } catch {
      setStatus({ kind: 'error', text: 'Нет соединения с базой продуктов' });
    }
  };

  const analyze = async (uri: string | null | undefined) => {
    if (!uri) {
      locked.current = false;
      setStatus({ kind: 'scanning' });
      return;
    }
    setStatus({ kind: 'loading', text: 'ИИ считает КБЖУ по фото…' });
    try {
      const est = await recognizeFood(uri, coachContext());
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.replace({
        pathname: '/add-food',
        params: {
          draft: encodeDraft({
            name: est.name,
            per100g: perHundredFromPortion(est, est.portion_grams),
            defaultGrams: est.portion_grams,
            source: 'ai_vision',
            confidence: est.confidence,
          }),
        },
      });
    } catch (e) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setStatus({ kind: 'error', text: e instanceof Error ? e.message : 'Не удалось распознать фото' });
    }
  };

  const snap = async () => {
    locked.current = true;
    try {
      const pic = await camera.current?.takePictureAsync({ quality: 0.8, shutterSound: false });
      await analyze(pic?.uri);
    } catch {
      setStatus({ kind: 'error', text: 'Камера недоступна' });
    }
  };

  const fromGallery = async () => {
    locked.current = true;
    await analyze(await pickImage('library'));
  };

  if (!permission) return <View style={styles.center} />;
  if (!permission.granted) {
    return (
      <View style={[styles.center, { padding: spacing.xl, gap: spacing.lg }]}>
        <Ionicons name="camera-outline" size={56} color={colors.accent} />
        <Text style={[font.h2, { textAlign: 'center' }]}>Нужен доступ к камере</Text>
        <Text style={[font.caption, { textAlign: 'center' }]}>
          Чтобы сканировать штрих-коды, коды «Честный ЗНАК» и фотографировать еду.
        </Text>
        <Button title="Разрешить" onPress={requestPermission} style={{ alignSelf: 'stretch' }} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView
        ref={camera}
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'qr', 'datamatrix'] }}
        onBarcodeScanned={status.kind === 'scanning' ? onScanned : undefined}
      />

      <View style={styles.overlay} pointerEvents="none">
        <View style={styles.frame}>
          {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
            <View key={c} style={[styles.corner, styles[c]]} />
          ))}
        </View>
        <Text style={[font.caption, { color: '#fff', marginTop: spacing.lg, textAlign: 'center' }]}>
          Штрих-код, QR или DataMatrix «Честный ЗНАК»
        </Text>
      </View>

      <View style={styles.bottom}>
        {status.kind === 'loading' ? (
          <View style={styles.panel}>
            <ActivityIndicator color={colors.accent} />
            <Text style={font.body}>{status.text}</Text>
          </View>
        ) : status.kind === 'not_found' || status.kind === 'error' ? (
          <View style={[styles.panel, { flexDirection: 'column', alignItems: 'stretch' }]}>
            <Text style={font.h3}>
              {status.kind === 'error'
                ? status.text
                : status.code.kind === 'product'
                  ? 'Продукт не найден в базе'
                  : 'Это не код товара'}
            </Text>
            {status.kind === 'not_found' && status.code.kind === 'product' ? (
              <Text style={font.caption}>
                {SOURCE_LABEL[status.code.source]} · EAN-13 {status.code.ean}
                {status.code.gtin14 ? ` (GTIN ${status.code.gtin14})` : ''}
              </Text>
            ) : null}
            <Text style={font.caption}>Сфотографируй этикетку или тарелку — ИИ рассчитает КБЖУ.</Text>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button title="Фото еды" icon="camera" onPress={snap} style={{ flex: 1 }} />
              <Button
                title="Ещё раз"
                variant="secondary"
                onPress={() => {
                  locked.current = false;
                  setStatus({ kind: 'scanning' });
                }}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around' }}>
            <Pressable onPress={fromGallery} style={styles.roundBtn}>
              <Ionicons name="images" size={24} color="#fff" />
            </Pressable>
            <Pressable onPress={snap} style={styles.shutter}>
              <Ionicons name="sparkles" size={28} color={colors.accentText} />
            </Pressable>
            <Pressable onPress={() => setTorch((t) => !t)} style={styles.roundBtn}>
              <Ionicons name={torch ? 'flashlight' : 'flashlight-outline'} size={24} color="#fff" />
            </Pressable>
          </View>
        )}
        {status.kind === 'scanning' ? (
          <Text style={[font.caption, { textAlign: 'center', color: '#fff', marginTop: spacing.sm }]}>
            Кнопка ✦ — распознать блюдо по фото
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const C = 28;
const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  frame: { width: 260, height: 200 },
  corner: { position: 'absolute', width: C, height: C, borderColor: colors.accent },
  tl: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 12 },
  tr: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 12 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 12 },
  br: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 12 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: spacing.lg, paddingBottom: 40 },
  panel: {
    backgroundColor: colors.card,
    borderColor: colors.cardBorder,
    borderWidth: 1,
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
  },
  shutter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 4,
    borderColor: 'rgba(255,255,255,0.4)',
  },
  roundBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(23,27,33,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
