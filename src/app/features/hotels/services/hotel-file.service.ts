import { Injectable, inject } from '@angular/core';
import {
  Storage,
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytes,
} from '@angular/fire/storage';

export const MAX_GOLF_PDF_BYTES = 10 * 1024 * 1024; // also enforced by storage.rules

// Files of a hotel in Firebase Storage: hotels/{companyId}/{hotelId}/...
@Injectable({ providedIn: 'root' })
export class HotelFileService {
  private storage = inject(Storage);

  async upload(path: string, file: File): Promise<void> {
    await uploadBytes(ref(this.storage, path), file, { contentType: 'application/pdf' });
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
