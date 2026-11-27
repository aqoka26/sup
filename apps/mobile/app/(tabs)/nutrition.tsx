import { toLocalDate } from '@volt/calculations';
import { router } from 'expo-router';
import { Text } from 'react-native';
import {
  getActiveGoal,
  getDayNutrition,
  getProfile,
  listWaterForDay,
} from '../../src/core/data/queries';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, ProgressBar, Screen } from '../../src/ui/components';
import { CalorieRing, MacroBars } from '../../src/ui/MacroBars';
import { colors, t } from '../../src/ui/theme';

export default function Nutrition() {
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const { data } = useLiveQuery(
    async (db) => ({
      goal: await getActiveGoal(db),
      eaten: await getDayNutrition(db, today),
      water: await listWaterForDay(db, today),
      profile: await getProfile(db),
    }),
    [today],
  );
  const water = data?.water.reduce((s, w) => s + w.amountMl, 0) ?? 0;
  return (
    <Screen>
      <Text style={t.h1}>Питание</Text>
      {data?.goal ? (
        <Card title="Сегодня">
          <CalorieRing eaten={data.eaten.calories} goal={data.goal.calories} />
          <MacroBars eaten={data.eaten} goal={data.goal} />
          <Text style={t.caption}>
            {data.goal.manualCalories ? 'Нормы заданы вручную.' : 'Нормы рассчитаны по анкете.'}
          </Text>
        </Card>
      ) : null}
      <Card title="Вода">
        <ProgressBar
          value={water}
          max={data?.goal?.waterMl ?? 0}
          color={colors.info}
          label="Вода за сегодня"
        />
        <Text style={t.caption}>
          {water} из {data?.goal?.waterMl ?? 0} мл
        </Text>
        <Button kind="secondary" label="Добавить воду" onPress={() => router.push('/water')} />
      </Card>
      {data?.profile?.allergies.length ? (
        <Card title="Аллергии">
          <Text style={t.body}>{data.profile.allergies.join(', ')}</Text>
        </Card>
      ) : null}
      <Card title="Дневник питания">
        <Text style={t.bodySecondary}>
          Дневник, сканер штрихкодов, база продуктов и рецепты появятся в следующем обновлении.
        </Text>
      </Card>
    </Screen>
  );
}
