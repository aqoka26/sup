import * as SecureStore from 'expo-secure-store';
import type { SecureKeyValue } from '../core/auth/session';

/** Токены — только в Android Keystore через SecureStore, не в SQLite и не в AsyncStorage. */
export const secureStore: SecureKeyValue = {
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) =>
    SecureStore.setItemAsync(key, value, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  delete: (key) => SecureStore.deleteItemAsync(key),
};
