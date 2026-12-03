import { useEffect, useState } from 'react';
import { Alert, Text } from 'react-native';
import { getProfile } from '../../src/core/data/queries';
import {
  getEnabledHealthTypes,
  HC_AI_CONSENT_KEY,
  HC_LAST_IMPORT_KEY,
  HEALTH_TYPES,
  importHealthData,
  setEnabledHealthTypes,
  type HealthImportResult,
  type HealthType,
} from '../../src/core/progress/health-connect';
import {
  currentHealthPermissions,
  healthConnectAvailability,
  nativeHealthReader,
  openHealthSettings,
  requestHealthPermissions,
  revokeHealthPermissions,
  type HealthAvailability,
} from '../../src/core/progress/health-connect-native';
import { getSetting, setSetting } from '../../src/core/training/workout';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, Chips, ErrorText, Screen } from '../../src/ui/components';
import { HEALTH_TYPE_LABELS } from '../../src/ui/labels';
import { colors, t } from '../../src/ui/theme';

const dateTimeFmt = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** Health Connect: выбор типов, разрешения только на чтение, импорт с дедупликацией, отзыв. */
export default function Health() {
  const account = useAccount();
  const [availability, setAvailability] = useState<HealthAvailability | null>(null);
  const [granted, setGranted] = useState<HealthType[]>([]);
  const [wanted, setWanted] = useState<HealthType[]>([
    'steps',
    'sleep',
    'resting_heart_rate',
    'heart_rate',
    'weight',
    'hydration',
    'nutrition',
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { data } = useLiveQuery(
    async (db) => ({
      enabled: await getEnabledHealthTypes(db),
      last: await getSetting(db, HC_LAST_IMPORT_KEY),
      aiConsent: (await getSetting(db, HC_AI_CONSENT_KEY)) === '1',
      profile: await getProfile(db),
    }),
    [],
  );

  useEffect(() => {
    void (async () => {
      const a = await healthConnectAvailability();
      setAvailability(a);
      if (a === 'available') setGranted(await currentHealthPermissions().catch(() => []));
    })();
  }, []);
  useEffect(() => {
    if (data?.enabled.length) setWanted(data.enabled);
  }, [data?.enabled.join(',')]);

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
      account.store.bus.emit('local');
    }
  };

  const report = (r: HealthImportResult, head: string) => {
    const parts = [
      r.stepsDays ? `шаги — ${r.stepsDays} дн.` : null,
      r.sleepDays ? `сон — ${r.sleepDays} дн.` : null,
      r.heartRateDays ? `пульс — ${r.heartRateDays} дн.` : null,
      r.weights ? `взвешиваний — ${r.weights}` : null,
      r.bodyFat ? `% жира — ${r.bodyFat}` : null,
      r.waterEntries ? `воды — ${r.waterEntries} записей` : null,
      r.meals ? `приёмов пищи — ${r.meals}` : null,
    ].filter(Boolean);
    setNotice(`${head}: ${parts.length ? parts.join(', ') : 'новых данных нет'}.`);
    if (r.errors.length)
      setError(
        `Не удалось прочитать: ${r.errors.map((e) => `${HEALTH_TYPE_LABELS[e.type]} (${e.message})`).join(', ')}`,
      );
  };

  const connectAndImport = () =>
    run(async () => {
      if (!wanted.length) throw new Error('Выбери хотя бы один тип данных');
      const ok = await requestHealthPermissions(wanted);
      setGranted(ok);
      const types = wanted.filter((w) => ok.includes(w));
      await setEnabledHealthTypes(account.db, types);
      if (!types.length)
        throw new Error('Разрешения не выданы. Их можно выдать в настройках Health Connect.');
      const r = await importHealthData(
        account.actions,
        nativeHealthReader,
        types,
        30,
        data?.profile?.id ?? null,
      );
      report(r, 'Импортировано за 30 дней');
    });

  const refresh = () =>
    run(async () => {
      const types = (data?.enabled ?? []).filter((x) => granted.includes(x));
      const r = await importHealthData(
        account.actions,
        nativeHealthReader,
        types,
        7,
        data?.profile?.id ?? null,
      );
      report(r, 'Обновлено за 7 дней');
    });

  const revoke = () =>
    Alert.alert(
      'Отключить Health Connect?',
      'Разрешения будут отозваны. Уже импортированные данные останутся в дневнике.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Отключить',
          style: 'destructive',
          onPress: () =>
            void run(async () => {
              await revokeHealthPermissions();
              await setEnabledHealthTypes(account.db, []);
              setGranted([]);
            }),
        },
      ],
    );

  if (availability === 'unavailable' || availability === 'needs_update') {
    return (
      <Screen edges={['bottom']}>
        <Card title="Health Connect недоступен">
          <Text style={t.bodySecondary}>
            {availability === 'needs_update'
              ? 'Обнови приложение Health Connect из Google Play и вернись на этот экран.'
              : 'На этом телефоне нет Health Connect (нужен Android 9+ с Health Connect из Google Play) или приложение запущено не из установленной сборки.'}
          </Text>
          <Text style={t.caption}>
            Шаги, сон и пульс можно ввести вручную на экране «Восстановление».
          </Text>
        </Card>
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      <Text style={t.bodySecondary}>
        VOLT FIT только читает выбранные данные из Health Connect и ничего туда не записывает. После
        подключения данные подтягиваются сами при каждом открытии приложения (не чаще раза в 15
        минут): шаги, сон и пульс — в восстановление, вес и % жира — в замеры, вода — в дневник
        воды, еда из других приложений — в дневник питания. Совпадающие записи с телефона и часов не
        суммируются дважды.
      </Text>
      <Card title="Какие данные читать">
        <Chips
          multiple
          options={HEALTH_TYPES.map((h) => ({ value: h, label: HEALTH_TYPE_LABELS[h] }))}
          value={wanted}
          onChange={(v) => setWanted((w) => (w.includes(v) ? w.filter((x) => x !== v) : [...w, v]))}
        />
        <Text style={t.caption}>
          Разрешено:{' '}
          {granted.length ? granted.map((g) => HEALTH_TYPE_LABELS[g]).join(', ') : 'ничего'}
          {data?.last ? ` · последний импорт ${dateTimeFmt.format(new Date(data.last))}` : ''}
        </Text>
        <Button
          label="Подключить и импортировать"
          loading={busy}
          onPress={() => void connectAndImport()}
        />
        {data?.enabled.length ? (
          <Button
            kind="secondary"
            label="Синхронизировать сейчас"
            disabled={busy}
            onPress={() => void refresh()}
          />
        ) : null}
      </Card>
      <ErrorText>{error}</ErrorText>
      {notice ? <Text style={[t.caption, { color: colors.success }]}>{notice}</Text> : null}
      <Card title="Передача данных ИИ-тренеру">
        <Text style={t.bodySecondary}>
          {data?.aiConsent
            ? 'Разрешено: ИИ-тренер может учитывать сон, шаги и пульс в советах.'
            : 'Не разрешено: данные здоровья не передаются ИИ-тренеру.'}
        </Text>
        <Button
          kind="secondary"
          label={data?.aiConsent ? 'Запретить передачу ИИ' : 'Разрешить передачу ИИ'}
          onPress={() =>
            void run(() => setSetting(account.db, HC_AI_CONSENT_KEY, data?.aiConsent ? null : '1'))
          }
        />
      </Card>
      <Button kind="ghost" label="Настройки Health Connect" onPress={openHealthSettings} />
      {granted.length ? (
        <Button kind="danger" label="Отозвать разрешения" disabled={busy} onPress={revoke} />
      ) : null}
    </Screen>
  );
}
