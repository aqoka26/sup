import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { logWeight } from '../src/core/data/actions';
import { getProfile, listMeasurements } from '../src/core/data/queries';
import { useAccount, useLiveQuery } from '../src/state/AppProvider';
import { Button, Card, ErrorText, Field, Row, Screen } from '../src/ui/components';
import { t } from '../src/ui/theme';

const dateFmt = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export default function LogWeight() {
  const account = useAccount();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const data = useLiveQuery(
    async (db) => ({ profile: await getProfile(db), history: await listMeasurements(db, 20) }),
    [],
  );

  const save = async () => {
    const kg = Number(value.replace(',', '.'));
    if (!(kg >= 25 && kg <= 350)) return setError('Вес от 25 до 350 кг');
    setSaving(true);
    try {
      await logWeight(account.actions, kg, data.data?.profile?.id ?? null);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить');
    } finally {
      setSaving(false);
    }
  };

  const weights = (data.data?.history ?? []).flatMap((m) => {
    const w = m.values.find((v) => v.metric === 'weight');
    return w ? [{ id: m.id, at: m.measuredAt, value: w.value, unit: w.unit }] : [];
  });

  return (
    <Screen edges={['bottom']}>
      <Field label="Вес, кг" value={value} onChangeText={setValue} keyboardType="decimal-pad" />
      <ErrorText>{error}</ErrorText>
      <Button label="Сохранить" onPress={() => void save()} loading={saving} />
      <Card title="История">
        {weights.length ? (
          weights.map((w) => (
            <Row key={w.id} style={{ justifyContent: 'space-between' }}>
              <Text style={t.body}>
                {w.value.toFixed(1)} {w.unit === 'lb' ? 'фунт.' : 'кг'}
              </Text>
              <Text style={t.caption}>{dateFmt.format(new Date(w.at))}</Text>
            </Row>
          ))
        ) : (
          <Text style={t.bodySecondary}>Записей пока нет</Text>
        )}
      </Card>
    </Screen>
  );
}
