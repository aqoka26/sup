import { router } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { listUserProducts } from '../../src/core/nutrition/catalog';
import { useLiveQuery } from '../../src/state/AppProvider';
import { Button, Screen } from '../../src/ui/components';
import { fmt } from '../../src/ui/labels';
import { listItemStyle } from '../../src/ui/nutrition';
import { t } from '../../src/ui/theme';

export default function MyProducts() {
  const { data } = useLiveQuery((db) => listUserProducts(db), []);
  return (
    <Screen edges={['bottom']}>
      <Button label="Создать продукт" onPress={() => router.push('/food/product-form')} />
      {data?.length === 0 ? (
        <Text style={t.bodySecondary}>
          Здесь будут продукты, которых нет в каталоге: добавь их по этикетке, и они найдутся
          поиском и по штрихкоду.
        </Text>
      ) : null}
      {data?.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="button"
          accessibilityLabel={`Изменить ${p.name}`}
          onPress={() => router.push({ pathname: '/food/product-form', params: { id: p.id } })}
          style={listItemStyle}
        >
          <Text style={t.body}>{p.name}</Text>
          <Text style={t.caption}>
            {[
              p.brand,
              `${fmt(p.nutrition.calories, 0)} ккал / 100 ${p.baseUnit === 'ml' ? 'мл' : 'г'}`,
              p.gtin14 ? `штрихкод ${p.gtin14.replace(/^0/, '')}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </Pressable>
      ))}
    </Screen>
  );
}
