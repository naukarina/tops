import { Injectable, inject } from '@angular/core';
import {
  Storage,
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytes,
} from '@angular/fire/storage';

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // also enforced by storage.rules
export const MAX_PHOTOS = 20;
// Photo types the storage rules accept, with the file extension used for them
export const PHOTO_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

// Files of a hotel in Firebase Storage: hotels/{companyId}/{hotelId}/...
@Injectable({ providedIn: 'root' })
export class HotelFileService {
  private storage = inject(Storage);

  /** Uploads a file and returns its download link. */
  async upload(path: string, file: File): Promise<string> {
    const fileRef = ref(this.storage, path);
    await uploadBytes(fileRef, file, { contentType: file.type });
    return getDownloadURL(fileRef);
  }

  url(path: string): Promise<string> {
    return getDownloadURL(ref(this.storage, path));
  }

  /** Deletes a file; one that is already gone is not an error. */
  async remove(path: string): Promise<void> {
    try {
      await deleteObject(ref(this.storage, path));
    } catch (error: any) {
      if (error?.code !== 'storage/object-not-found') throw error;
    }
  }
}
