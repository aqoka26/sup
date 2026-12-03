import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Высота шапки стека: Material — 56 dp, iOS — 44 pt. */
const HEADER_HEIGHT = Platform.OS === 'ios' ? 44 : 56;

/**
 * Смещение для KeyboardAvoidingView на экранах со стандартной шапкой. При edge-to-edge
 * (обязателен в Android 15+) окно не сжимается под клавиатуру, поэтому поведение
 * «padding» используется на обеих платформах.
 */
export function useKeyboardOffset(): number {
  return useSafeAreaInsets().top + HEADER_HEIGHT;
}
