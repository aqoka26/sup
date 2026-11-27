import { Text } from 'react-native';
import { getProfile } from '../../src/core/data/queries';
import { useLiveQuery } from '../../src/state/AppProvider';
import { Card, Row, Screen } from '../../src/ui/components';
import { EXPERIENCE_LABELS, LOCATION_LABELS } from '../../src/ui/labels';
import { t } from '../../src/ui/theme';

export default function Workouts() {
  const { data: profile } = useLiveQuery((db) => getProfile(db), []);
  return (
    <Screen>
      <Text style={t.h1}>Тренировки</Text>
      <Card title="Твои параметры">
        <Info
          label="Опыт"
          value={profile?.experienceLevel ? EXPERIENCE_LABELS[profile.experienceLevel] : '—'}
        />
        <Info
          label="Место"
          value={profile?.trainingLocation ? LOCATION_LABELS[profile.trainingLocation] : '—'}
        />
        <Info label="Дней в неделю" value={profile?.trainingDaysPerWeek?.toString() ?? '—'} />
        <Info
          label="Длительность"
          value={profile?.sessionDurationMin ? `${profile.sessionDurationMin} мин` : '—'}
        />
        <Info
          label="Оборудование"
          value={profile?.equipment.length ? profile.equipment.join(', ') : '—'}
        />
      </Card>
      <Card title="Каталог и программы">
        <Text style={t.bodySecondary}>
          Каталог упражнений, программы, активная тренировка с таймером отдыха и прогрессия нагрузки
          появятся в следующем обновлении. План будет подобран по параметрам выше.
        </Text>
      </Card>
    </Screen>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
      <Text style={t.bodySecondary}>{label}</Text>
      <Text style={[t.body, { flexShrink: 1, textAlign: 'right' }]}>{value}</Text>
    </Row>
  );
}
