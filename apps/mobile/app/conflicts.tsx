import { useCallback, useEffect, useState } from 'react';
import { Text } from 'react-native';
import type { SyncConflict } from '../src/core/sync/engine';
import { useAccount } from '../src/state/AppProvider';
import { Button, Card, Row, Screen } from '../src/ui/components';
import { t } from '../src/ui/theme';

const ENTITY_NAMES: Record<string, string> = {
  profiles: 'Профиль',
  user_goals: 'Цель',
  body_measurements: 'Замер',
  workout_sessions: 'Тренировка',
};

/** Поля, которые различаются у локальной и серверной версии. */
function diff(local: Record<string, unknown> | null, server: Record<string, unknown> | null) {
  const keys = new Set([...Object.keys(local ?? {}), ...Object.keys(server ?? {})]);
  return [...keys].filter((k) => JSON.stringify(local?.[k]) !== JSON.stringify(server?.[k]));
}

function show(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (Array.isArray(v)) return v.length ? v.map(String).join(', ') : '—';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

export default function Conflicts() {
  const account = useAccount();
  const [items, setItems] = useState<SyncConflict[]>([]);
  const load = useCallback(() => {
    void account.engine.listConflicts().then(setItems);
  }, [account]);
  useEffect(() => {
    load();
    return account.store.bus.subscribe(load);
  }, [account, load]);

  return (
    <Screen edges={['bottom']}>
      <Text style={t.bodySecondary}>
        Эти записи изменили на двух устройствах одновременно. Выбери, какую версию оставить.
      </Text>
      {items.length === 0 ? <Text style={t.body}>Конфликтов нет.</Text> : null}
      {items.map((c) => (
        <Card key={c.id} title={ENTITY_NAMES[c.entity] ?? c.entity}>
          {diff(c.local, c.server).map((k) => (
            <Row key={k} style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <Text style={[t.caption, { flex: 1 }]}>{k}</Text>
              <Text style={[t.body, { flex: 1 }]}>Здесь: {show(c.local?.[k])}</Text>
              <Text style={[t.body, { flex: 1 }]}>Сервер: {show(c.server?.[k])}</Text>
            </Row>
          ))}
          <Row>
            <Button
              compact
              kind="secondary"
              label="Оставить мою"
              onPress={() => void account.engine.resolveConflict(c.id, 'local')}
            />
            <Button
              compact
              kind="secondary"
              label="Взять с сервера"
              onPress={() => void account.engine.resolveConflict(c.id, 'server')}
            />
          </Row>
        </Card>
      ))}
    </Screen>
  );
}
