import { toLocalDate } from '@volt/calculations';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { addWater } from '../src/core/data/actions';
import { listWaterForDay } from '../src/core/data/queries';
import { useAccount, useLiveQuery } from '../src/state/AppProvider';
import { Button, Card, ErrorText, Field, Row, Screen } from '../src/ui/components';
import { spacing, t } from '../src/ui/theme';

const timeFmt = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });

export default function WaterScreen() {
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const history = useLiveQuery((db) => listWaterForDay(db, today), [today]);

  const save = async () => {
    const ml = Math.round(Number(amount.replace(',', '.')));
    if (!(ml >= 1 && ml <= 5000)) return setError('Объём от 1 до 5000 мл');
    try {
      await addWater(account.actions, ml);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить');
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Field label="Объём, мл" value={amount} onChangeText={setAmount} keyboardType="number-pad" />
      <ErrorText>{error}</ErrorText>
      <Button label="Добавить" onPress={() => void save()} />
      <Card title="Сегодня">
        {history.data?.length ? (
          [...history.data].reverse().map((w) => (
            <Row key={w.id} style={{ justifyContent: 'space-between' }}>
              <Text style={t.body}>{w.amountMl} мл</Text>
              <View style={{ flexDirection: 'row', gap: spacing.xs, alignItems: 'center' }}>
                <Text style={t.caption}>{timeFmt.format(new Date(w.consumedAt))}</Text>
                <Button
                  compact
                  kind="ghost"
                  label="Удалить"
                  accessibilityHint={`Удалить запись ${w.amountMl} мл`}
                  onPress={() => void account.store.remove('water_entries', w.id)}
                />
              </View>
            </Row>
          ))
        ) : (
          <Text style={t.bodySecondary}>Записей пока нет</Text>
        )}
      </Card>
    </Screen>
  );
}
