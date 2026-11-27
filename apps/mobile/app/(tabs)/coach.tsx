import { Text } from 'react-native';
import { Card, Screen } from '../../src/ui/components';
import { t } from '../../src/ui/theme';

export default function Coach() {
  return (
    <Screen>
      <Text style={t.h1}>ИИ-Тренер</Text>
      <Card>
        <Text style={t.body}>
          ИИ-тренер будет отвечать на вопросы о тренировках и питании, опираясь на твой профиль и
          журнал. Расчёты калорий и нагрузки он не придумывает — их делает приложение по формулам.
        </Text>
        <Text style={t.bodySecondary}>
          Подключение к модели появится в одном из следующих обновлений.
        </Text>
      </Card>
    </Screen>
  );
}
