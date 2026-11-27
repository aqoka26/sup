import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Button, Card, Input, Screen } from '@/components/ui';
import { LIFT_LABELS, useApp, type Lift, type Measurement } from '@/store/AppStore';
import { font, spacing } from '@/theme';

type Field = keyof Omit<Measurement, 'id' | 'measured_on'>;

const BODY: { key: Field; label: string; suffix: string }[] = [
  { key: 'weight_kg', label: 'Вес', suffix: 'кг' },
  { key: 'body_fat_pct', label: 'Жир', suffix: '%' },
  { key: 'chest_cm', label: 'Грудь', suffix: 'см' },
  { key: 'waist_cm', label: 'Талия', suffix: 'см' },
  { key: 'hips_cm', label: 'Бёдра', suffix: 'см' },
  { key: 'biceps_cm', label: 'Бицепс', suffix: 'см' },
  { key: 'forearm_cm', label: 'Предплечье', suffix: 'см' },
  { key: 'quads_cm', label: 'Квадрицепс', suffix: 'см' },
  { key: 'calves_cm', label: 'Икры', suffix: 'см' },
];

const parse = (s: string | undefined) => {
  const v = parseFloat((s ?? '').replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : null;
};

export default function MeasurementsScreen() {
  const { addMeasurement, addStrength, profile } = useApp();
  const [values, setValues] = useState<Partial<Record<Field, string>>>({ weight_kg: String(profile.weightKg) });
  const [lifts, setLifts] = useState<Partial<Record<Lift, string>>>({});

  const save = () => {
    const m = Object.fromEntries(BODY.map((b) => [b.key, parse(values[b.key])])) as Omit<Measurement, 'id' | 'measured_on'>;
    if (Object.values(m).some((v) => v != null)) addMeasurement(m);
    (Object.keys(LIFT_LABELS) as Lift[]).forEach((l) => {
      const v = parse(lifts[l]);
      if (v) addStrength(l, v);
    });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.back();
  };

  const rows: (typeof BODY)[] = [];
  for (let i = 0; i < BODY.length; i += 2) rows.push(BODY.slice(i, i + 2));

  return (
    <Screen edges={['bottom']}>
      <Card>
        <Text style={font.overline}>Антропометрия</Text>
        {rows.map((r, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: spacing.md }}>
            {r.map((b) => (
              <Input
                key={b.key}
                label={b.label}
                suffix={b.suffix}
                keyboardType="decimal-pad"
                value={values[b.key] ?? ''}
                onChangeText={(t) => setValues((v) => ({ ...v, [b.key]: t }))}
              />
            ))}
            {r.length === 1 ? <View style={{ flex: 1 }} /> : null}
          </View>
        ))}
      </Card>
      <Card>
        <Text style={font.overline}>Силовые рекорды (1ПМ)</Text>
        <View style={{ flexDirection: 'row', gap: spacing.md }}>
          {(Object.keys(LIFT_LABELS) as Lift[]).map((l) => (
            <Input
              key={l}
              label={LIFT_LABELS[l]}
              suffix="кг"
              keyboardType="decimal-pad"
              value={lifts[l] ?? ''}
              onChangeText={(t) => setLifts((v) => ({ ...v, [l]: t }))}
            />
          ))}
        </View>
      </Card>
      <Button title="Сохранить" icon="checkmark" onPress={save} />
    </Screen>
  );
}
