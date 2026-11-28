import type { FoodUnit } from '@volt/types';
import { Text, View } from 'react-native';
import { AmountSlider } from './AmountSlider';
import { Button, Chips, Field, Row } from './components';
import { unitLabel } from './labels';
import { spacing, t } from './theme';

export function parseAmount(s: string): number {
  const v = Number(s.replace(',', '.').trim());
  return Number.isFinite(v) ? v : NaN;
}

/** Ввод количества: единица, точное число, слайдер и быстрые значения. */
export function AmountEditor({
  units,
  unit,
  onUnit,
  amount,
  onAmount,
  servingSize,
  servingLabel,
  baseUnit,
}: {
  units: readonly FoodUnit[];
  unit: FoodUnit;
  onUnit: (u: FoodUnit) => void;
  amount: string;
  onAmount: (s: string) => void;
  servingSize: number | null;
  servingLabel: string | null;
  baseUnit: 'g' | 'ml';
}) {
  const value = parseAmount(amount);
  const isServing = unit === 'serving';
  const step = isServing ? 0.5 : 5;
  const max = isServing ? 6 : Math.max(500, Math.ceil(((servingSize ?? 100) * 4) / 50) * 50);
  const presets = isServing ? [0.5, 1, 1.5, 2] : [50, 100, 150, 200, 300];
  const fmtNum = (v: number) => String(v).replace('.', ',');
  return (
    <View style={{ gap: spacing.sm }}>
      {units.length > 1 ? (
        <Chips
          options={units.map((u) => ({
            value: u,
            label:
              u === 'serving'
                ? `${servingLabel ?? 'порция'} (${servingSize ?? '?'} ${baseUnit === 'ml' ? 'мл' : 'г'})`
                : unitLabel(u),
          }))}
          value={unit}
          onChange={onUnit}
        />
      ) : null}
      <Field
        label={`Количество, ${unitLabel(unit, servingLabel)}`}
        value={amount}
        onChangeText={onAmount}
        keyboardType="decimal-pad"
      />
      <AmountSlider
        value={Number.isFinite(value) ? value : 0}
        max={max}
        step={step}
        onChange={(v) => onAmount(fmtNum(v))}
        label={`Количество, ${unitLabel(unit, servingLabel)}`}
      />
      <Row style={{ gap: spacing.xs, flexWrap: 'wrap' }}>
        {presets.map((p) => (
          <Button
            key={p}
            compact
            kind="secondary"
            label={fmtNum(p)}
            onPress={() => onAmount(fmtNum(p))}
          />
        ))}
      </Row>
      {unit === 'ml' || (baseUnit === 'ml' && unit === 'g') ? (
        <Text style={t.caption}>Пересчёт мл ↔ г по плотности продукта.</Text>
      ) : null}
    </View>
  );
}
