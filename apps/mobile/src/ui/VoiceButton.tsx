import type { VoiceCommand } from '@volt/validation';
import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type RecordingOptions,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { describeError } from '../core/api/client';
import { parseVoice } from '../core/ai/voice';
import { useAccount } from '../state/AppProvider';
import { Button, ErrorText } from './components';
import { spacing, t } from './theme';

/** Короткая команда: моно 16 кГц, AAC. На Android — поток ADTS, на iOS — контейнер M4A. */
const OPTIONS: RecordingOptions = {
  extension: Platform.OS === 'ios' ? '.m4a' : '.aac',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 32000,
  android: { outputFormat: 'aac_adts', audioEncoder: 'aac' },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM },
  web: {},
};
const CONTENT_TYPE = Platform.OS === 'ios' ? 'audio/mp4' : 'audio/aac';
const MAX_SEC = 20;

/**
 * Кнопка голосовой команды: нажал — говоришь, нажал ещё раз — запись уходит на разбор.
 * Запись удаляется с устройства сразу после отправки; результат только предлагается экрану.
 */
export function VoiceButton({
  screen,
  onCommand,
  disabled,
}: {
  screen: Record<string, unknown>;
  onCommand: (cmd: VoiceCommand) => void;
  disabled?: boolean;
}) {
  const account = useAccount();
  const recorder = useAudioRecorder(OPTIONS);
  const [state, setState] = useState<'idle' | 'recording' | 'parsing'>('idle');
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const start = async () => {
    setError(null);
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError('Нужен доступ к микрофону. Его можно дать в настройках Android.');
      return;
    }
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    setState('recording');
    timer.current = setTimeout(() => void stop(), MAX_SEC * 1000);
  };

  const stop = async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setState('parsing');
    let file: File | null = null;
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      if (!recorder.uri) throw new Error('Запись не сохранилась');
      file = new File(recorder.uri);
      const bytes = await file.bytes();
      if (bytes.byteLength < 1000) throw new Error('Слишком короткая запись');
      onCommand(await parseVoice(account.api, bytes, CONTENT_TYPE, screen));
    } catch (e) {
      setError(describeError(e));
    } finally {
      try {
        if (file?.exists) file.delete();
      } catch {
        // запись во временной папке; система удалит её сама
      }
      setState('idle');
    }
  };

  return (
    <View style={{ gap: spacing.xxs }}>
      <Button
        compact
        kind={state === 'recording' ? 'primary' : 'secondary'}
        label={
          state === 'recording'
            ? 'Готово, отправить'
            : state === 'parsing'
              ? 'Разбираю…'
              : '🎙 Голосом'
        }
        loading={state === 'parsing'}
        disabled={disabled || state === 'parsing'}
        onPress={() =>
          void (state === 'recording' ? stop() : start()).catch((e: unknown) => {
            setState('idle');
            setError(describeError(e));
          })
        }
      />
      {state === 'recording' ? (
        <Text style={t.caption}>Говори, например: «жим лёжа 80 на 8». До {MAX_SEC} секунд.</Text>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}
