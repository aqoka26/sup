import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import LottieView from 'lottie-react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import type { ExerciseMedia, MuscleGroup } from '@/data/exercises';
import { colors, font, radius } from '@/theme';

const ICONS: Record<MuscleGroup, React.ComponentProps<typeof MaterialCommunityIcons>['name']> = {
  chest: 'weight-lifter',
  back: 'human-handsup',
  legs: 'run-fast',
  shoulders: 'arm-flex-outline',
  biceps: 'arm-flex',
  triceps: 'arm-flex',
  abs: 'human',
  cardio: 'heart-pulse',
};

function LoopingVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    p.play();
  });
  return <VideoView player={player} style={{ width: '100%', height: '100%' }} contentFit="cover" nativeControls={false} />;
}

/** Placeholder animation when an exercise has no media yet. */
function PulsePlaceholder({ group }: { group: MuscleGroup }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [v]);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      <Animated.View
        style={{
          transform: [
            { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [8, -8] }) },
            { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.95, 1.05] }) },
          ],
        }}
      >
        <MaterialCommunityIcons name={ICONS[group]} size={96} color={colors.accent} />
      </Animated.View>
      <Text style={font.caption}>Демонстрация техники</Text>
    </View>
  );
}

export function ExerciseDemo({ media, group }: { media?: ExerciseMedia; group: MuscleGroup }) {
  return (
    <View
      style={{
        height: 220,
        borderRadius: radius.card,
        overflow: 'hidden',
        backgroundColor: colors.elevated,
        borderWidth: 1,
        borderColor: colors.cardBorder,
      }}
    >
      {media?.type === 'video' ? (
        <LoopingVideo uri={media.uri} />
      ) : media?.type === 'lottie' ? (
        <LottieView source={{ uri: media.uri }} autoPlay loop style={{ flex: 1 }} />
      ) : media?.type === 'gif' ? (
        <Image source={{ uri: media.uri }} style={{ flex: 1 }} contentFit="cover" autoplay />
      ) : (
        <PulsePlaceholder group={group} />
      )}
    </View>
  );
}
