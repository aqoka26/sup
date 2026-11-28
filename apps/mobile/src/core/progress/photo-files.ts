import { Directory, File, Paths } from 'expo-file-system';
import type { PhotoFileStore } from './photos';

/**
 * Хранение фото прогресса в приватной папке приложения (documentDirectory/progress-photos).
 * Другие приложения и галерея телефона к этой папке доступа не имеют.
 */
function photosDir(): Directory {
  const dir = new Directory(Paths.document, 'progress-photos');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export const expoPhotoFiles: PhotoFileStore = {
  async importFile(sourceUri, id) {
    const target = new File(photosDir(), `${id}.jpg`);
    await new File(sourceUri).copy(target, { overwrite: true });
    return { uri: target.uri, size: target.size ?? 0 };
  },
  async write(id, bytes) {
    const target = new File(photosDir(), `${id}.jpg`);
    if (!target.exists) target.create({ intermediates: true });
    await target.write(bytes);
    return { uri: target.uri, size: target.size ?? bytes.byteLength };
  },
  async read(uri) {
    return new File(uri).bytes();
  },
  async remove(uri) {
    const f = new File(uri);
    if (f.exists) f.delete();
  },
};
