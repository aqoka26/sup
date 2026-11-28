import { router } from 'expo-router';
import { Alert, Text, View } from 'react-native';
import { deleteMeasurement, listMeasurementsSince } from '../../src/core/progress/measurements';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, Row, Screen } from '../../src/ui/components';
import { BODY_FAT_METHOD_LABELS, fmt, MEASUREMENT_LABELS, SIDE_LABELS } from '../../src/ui/labels';
import { spacing, t } from '../../src/ui/theme';

const dateFmt = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const UNIT = { kg: 'кг', lb: 'фунт.', cm: 'см', in: 'дюйм.', percent: '%' } as const;
const SOURCE = { manual: '', health_connect: ' · Health Connect', import: ' · импорт' } as const;

export default function Measurements() {
  const account = useAccount();
  const { data } = useLiveQuery(
    async (db) => (await listMeasurementsSince(db, null)).reverse(),
    [],
  );

  const confirmDelete = (id: string) =>
    Alert.alert('Удалить замер?', 'Запись будет удалена на всех устройствах.', [
      { text: 'Отмена', style: 'cancel' },
      {
        text: 'Удалить',
        style: 'destructive',
        onPress: () => void deleteMeasurement(account.actions, id),
      },
    ]);

  return (
    <Screen edges={['bottom']}>
      <Button label="Новый замер" onPress={() => router.push('/progress/measure')} />
      {data?.length === 0 ? <Text style={t.bodySecondary}>Замеров пока нет</Text> : null}
      {data?.map((m) => (
        <Card key={m.id} title={dateFmt.format(new Date(m.measuredAt))}>
          {m.values.map((v) => (
            <Row key={`${v.metric}:${v.side}`} style={{ justifyContent: 'space-between' }}>
              <Text style={t.bodySecondary}>
                {MEASUREMENT_LABELS[v.metric]}
                {v.side !== 'none' ? ` ${SIDE_LABELS[v.side]}` : ''}
              </Text>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={t.body}>
                  {fmt(v.value)} {UNIT[v.unit]}
                </Text>
                {v.method ? (
                  <Text style={t.caption}>{BODY_FAT_METHOD_LABELS[v.method]}</Text>
                ) : null}
              </View>
            </Row>
          ))}
          {m.note || m.source !== 'manual' ? (
            <Text style={t.caption}>
              {m.note ?? ''}
              {SOURCE[m.source]}
            </Text>
          ) : null}
          <View style={{ marginTop: spacing.xxs }}>
            <Button compact kind="ghost" label="Удалить" onPress={() => confirmDelete(m.id)} />
          </View>
        </Card>
      ))}
    </Screen>
  );
}
