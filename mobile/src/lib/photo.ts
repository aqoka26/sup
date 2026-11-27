import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { analyzeFoodPhoto, type FoodEstimate } from './api';

/** Downscale to ≤1024px JPEG and return base64 — keeps uploads to Gemini small. */
export async function toUploadBase64(uri: string): Promise<string> {
  const ref = await ImageManipulator.manipulate(uri).resize({ width: 1024 }).renderAsync();
  const out = await ref.saveAsync({ base64: true, compress: 0.7, format: SaveFormat.JPEG });
  if (!out.base64) throw new Error('Не удалось подготовить фото');
  return out.base64;
}

export async function recognizeFood(uri: string, context?: unknown, hint?: string): Promise<FoodEstimate> {
  const b64 = await toUploadBase64(uri);
  return analyzeFoodPhoto(b64, 'image/jpeg', context, hint);
}

export async function pickImage(source: 'camera' | 'library'): Promise<string | null> {
  const perm =
    source === 'camera'
      ? await ImagePicker.requestCameraPermissionsAsync()
      : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return null;
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8, allowsEditing: false };
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  return res.canceled ? null : res.assets[0]?.uri ?? null;
}

/** Copies a progress photo into the app's document directory so it survives cache cleanup. */
export async function savePhotoLocally(uri: string): Promise<string> {
  const dir = new Directory(Paths.document, 'progress');
  if (!dir.exists) dir.create({ intermediates: true });
  const dest = new File(dir, `${Date.now()}.jpg`);
  await new File(uri).copy(dest);
  return dest.uri;
}

export function deleteLocalPhoto(uri: string): void {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // already gone
  }
}
