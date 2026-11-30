import { toLocalDate } from '@volt/calculations';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Text, View } from 'react-native';
import type { SyncEntity } from '@volt/types';
import {
  applyImport,
  buildExport,
  EXPORT_SECTIONS,
  measurementsFromCsv,
  parseExportJson,
  previewImport,
  toCsv,
  type ExportSection,
  type ImportPreview,
} from '../../src/core/progress/export-import';
import { useAccount } from '../../src/state/AppProvider';
import { Button, Card, Chips, ErrorText, Row, Screen } from '../../src/ui/components';
import { colors, spacing, t } from '../../src/ui/theme';

const SECTION_LABELS: Record<ExportSection, string> = {
  workouts: 'Тренировки',
  nutrition: 'Питание',
  measurements: 'Замеры',
  recovery: 'Восстановление',
  planner: 'Календарь',
};
const ENTITY_LABELS: Partial<Record<SyncEntity, string>> = {
  body_measurements: 'Замеры',
  food_entries: 'Записи питания',
  water_entries: 'Вода',
  user_products: 'Свои продукты',
  workout_sessions: 'Тренировки',
  workout_session_exercises: 'Упражнения в тренировках',
  workout_sets: 'Подходы',
  recovery_entries: 'Дни восстановления',
  supplement_entries: 'Приёмы добавок',
  planned_events: 'События календаря',
};

/** Экспорт (JSON — полный, CSV — таблица раздела) и импорт с предпросмотром. */
export default function DataScreen() {
  const account = useAccount();
  const [sections, setSections] = useState<ExportSection[]>([...EXPORT_SECTIONS]);
  const [csvSection, setCsvSection] = useState<ExportSection>('measurements');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось выполнить действие');
    } finally {
      setBusy(false);
    }
  };

  const share = async (name: string, content: string, mimeType: string) => {
    const file = new File(Paths.cache, name);
    if (file.exists) file.delete();
    file.create();
    file.write(content);
    if (!(await Sharing.isAvailableAsync()))
      throw new Error('На этом устройстве нельзя поделиться файлом');
    await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: name });
  };

  const stamp = () => toLocalDate(new Date(), account.actions.timeZone);

  const exportJson = () =>
    run(async () => {
      if (!sections.length) throw new Error('Выбери хотя бы один раздел');
      const data = await buildExport(account.db, sections, new Date());
      await share(`volt-fit-${stamp()}.json`, JSON.stringify(data, null, 2), 'application/json');
    });

  const exportCsv = () =>
    run(async () => {
      const data = await buildExport(account.db, [csvSection], new Date());
      await share(`volt-fit-${csvSection}-${stamp()}.csv`, toCsv(data, csvSection), 'text/csv');
    });

  const pick = () =>
    run(async () => {
      setPreview(null);
      const res = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/csv', 'text/comma-separated-values', 'text/plain'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (res.canceled || !res.assets[0]) return;
      const asset = res.assets[0];
      if ((asset.size ?? 0) > 20 * 1024 * 1024) throw new Error('Файл больше 20 МБ');
      const text = await new File(asset.uri).text();
      setFileName(asset.name);
      if (
        text
          .trimStart()
          .replace(/^\uFEFF/, '')
          .startsWith('{')
      ) {
        const parsed = parseExportJson(text);
        setPreview(await previewImport(account.db, parsed.data, account.actions.newId));
      } else {
        const csv = measurementsFromCsv(text);
        const p = await previewImport(
          account.db,
          { body_measurements: csv.records },
          account.actions.newId,
        );
        p.errors.unshift(...csv.errors.slice(0, 10));
        p.invalid += csv.errors.length;
        setPreview(p);
      }
    });

  const confirm = () =>
    run(async () => {
      if (!preview) return;
      const n = await applyImport(account.actions, preview);
      setPreview(null);
      setNotice(`Импортировано записей: ${n}. Они синхронизируются с облаком.`);
    });

  const addedTotal = preview ? Object.values(preview.added).reduce((s, n) => s + (n ?? 0), 0) : 0;

  return (
    <Screen edges={['bottom']}>
      <Card title="Экспорт JSON">
        <Text style={t.caption}>
          Полная копия выбранных разделов. Этот файл можно импортировать обратно.
        </Text>
        <Chips
          multiple
          options={EXPORT_SECTIONS.map((s) => ({ value: s, label: SECTION_LABELS[s] }))}
          value={sections}
          onChange={(v) =>
            setSections((x) => (x.includes(v) ? x.filter((y) => y !== v) : [...x, v]))
          }
        />
        <Button label="Экспортировать JSON" loading={busy} onPress={() => void exportJson()} />
      </Card>
      <Card title="Экспорт CSV">
        <Text style={t.caption}>Таблица для Excel или Google Таблиц (разделитель «;»).</Text>
        <Chips
          options={EXPORT_SECTIONS.map((s) => ({ value: s, label: SECTION_LABELS[s] }))}
          value={csvSection}
          onChange={setCsvSection}
        />
        <Button
          kind="secondary"
          label="Экспортировать CSV"
          disabled={busy}
          onPress={() => void exportCsv()}
        />
      </Card>
      <Card title="Импорт">
        <Text style={t.caption}>
          Поддерживается JSON-экспорт VOLT FIT и CSV замеров (формат VOLT FIT или две колонки
          «дата;вес»). Перед записью покажем, что будет добавлено; совпадающие записи пропускаются.
        </Text>
        <Button kind="secondary" label="Выбрать файл" disabled={busy} onPress={() => void pick()} />
        {preview ? (
          <View style={{ gap: spacing.xxs }}>
            <Text style={t.bodyStrong}>{fileName}</Text>
            {Object.entries(preview.added).map(([e, n]) => (
              <Row key={e} style={{ justifyContent: 'space-between' }}>
                <Text style={t.bodySecondary}>{ENTITY_LABELS[e as SyncEntity] ?? e}</Text>
                <Text style={t.body}>+{n}</Text>
              </Row>
            ))}
            <Text style={t.caption}>
              Уже есть (пропущено): {preview.duplicates} · с ошибками: {preview.invalid}
            </Text>
            {preview.errors.slice(0, 5).map((e, i) => (
              <Text key={i} style={[t.caption, { color: colors.warning }]}>
                {e}
              </Text>
            ))}
            <Button
              label={addedTotal ? `Импортировать ${addedTotal}` : 'Нечего импортировать'}
              disabled={!addedTotal || busy}
              onPress={() => void confirm()}
            />
            <Button kind="ghost" label="Отмена" onPress={() => setPreview(null)} />
          </View>
        ) : null}
      </Card>
      <ErrorText>{error}</ErrorText>
      {notice ? <Text style={[t.caption, { color: colors.success }]}>{notice}</Text> : null}
    </Screen>
  );
}
