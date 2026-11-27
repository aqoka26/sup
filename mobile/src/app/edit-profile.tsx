import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Button, Card, Chip, Input, Screen } from '@/components/ui';
import { ACTIVITY_LABELS, type Activity } from '@/lib/nutrition';
import { useApp, type Profile } from '@/store/AppStore';
import { font, spacing } from '@/theme';

const EXPERIENCE: Record<Profile['experience'], string> = { beginner: 'Новичок', intermediate: 'Средний', advanced: 'Продвинутый' };
const PLACE: Record<Profile['place'], string> = { gym: 'Зал', home: 'Дом', outdoor: 'Улица' };

export default function EditProfileScreen() {
  const { profile, updateProfile } = useApp();
  const [p, setP] = useState<Profile>(profile);
  const [nums, setNums] = useState({
    birthYear: String(profile.birthYear),
    heightCm: String(profile.heightCm),
    weightKg: String(profile.weightKg),
    waterGoalMl: String(profile.waterGoalMl),
  });

  const num = (s: string, min: number, max: number, fallback: number) => {
    const v = parseFloat(s.replace(',', '.'));
    return Number.isFinite(v) && v >= min && v <= max ? v : fallback;
  };

  const save = () => {
    updateProfile({
      ...p,
      name: p.name.trim() || 'Атлет',
      birthYear: Math.round(num(nums.birthYear, 1920, 2020, profile.birthYear)),
      heightCm: num(nums.heightCm, 100, 250, profile.heightCm),
      weightKg: num(nums.weightKg, 30, 300, profile.weightKg),
      waterGoalMl: Math.round(num(nums.waterGoalMl, 500, 6000, profile.waterGoalMl)),
    });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.back();
  };

  return (
    <Screen edges={['bottom']}>
      <Card>
        <Input label="Имя" value={p.name} onChangeText={(name) => setP({ ...p, name })} />
        <Text style={font.overline}>Пол</Text>
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Chip label="Мужской" active={p.sex === 'male'} onPress={() => setP({ ...p, sex: 'male' })} />
          <Chip label="Женский" active={p.sex === 'female'} onPress={() => setP({ ...p, sex: 'female' })} />
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.md }}>
          <Input label="Год рождения" keyboardType="number-pad" value={nums.birthYear} onChangeText={(t) => setNums({ ...nums, birthYear: t })} />
          <Input label="Рост" suffix="см" keyboardType="decimal-pad" value={nums.heightCm} onChangeText={(t) => setNums({ ...nums, heightCm: t })} />
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.md }}>
          <Input label="Вес" suffix="кг" keyboardType="decimal-pad" value={nums.weightKg} onChangeText={(t) => setNums({ ...nums, weightKg: t })} />
          <Input label="Норма воды" suffix="мл" keyboardType="number-pad" value={nums.waterGoalMl} onChangeText={(t) => setNums({ ...nums, waterGoalMl: t })} />
        </View>
      </Card>

      <Card>
        <Text style={font.overline}>Активность</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {(Object.keys(ACTIVITY_LABELS) as Activity[]).map((a) => (
            <Chip key={a} label={ACTIVITY_LABELS[a]} active={p.activity === a} onPress={() => setP({ ...p, activity: a })} />
          ))}
        </View>
        <Text style={font.overline}>Уровень подготовки</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {(Object.keys(EXPERIENCE) as Profile['experience'][]).map((e) => (
            <Chip key={e} label={EXPERIENCE[e]} active={p.experience === e} onPress={() => setP({ ...p, experience: e })} />
          ))}
        </View>
        <Text style={font.overline}>Место тренировок</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {(Object.keys(PLACE) as Profile['place'][]).map((e) => (
            <Chip key={e} label={PLACE[e]} active={p.place === e} onPress={() => setP({ ...p, place: e })} />
          ))}
        </View>
      </Card>

      <Card>
        <Input
          label="Травмы и ограничения"
          placeholder="Например: протрузия L5-S1, болит правое плечо"
          multiline
          value={p.injuries}
          onChangeText={(injuries) => setP({ ...p, injuries })}
        />
        <Text style={font.caption}>ИИ-тренер исключит опасные упражнения и предложит замены.</Text>
      </Card>

      <Button title="Сохранить" icon="checkmark" onPress={save} />
    </Screen>
  );
}
