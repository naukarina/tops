import { inject, Injectable } from '@angular/core';
import {
  Firestore,
  collection,
  addDoc,
  doc,
  updateDoc,
  deleteDoc,
  collectionData,
  docData,
  query,
  where,
  getDocs,
  setDoc,
  writeBatch,
  DocumentReference,
} from '@angular/fire/firestore';

/** One write of a batch; see BaseService.createOp / updateOp / commitBatch. */
export interface BatchWriteOp {
  kind: 'set' | 'update' | 'delete';
  ref: DocumentReference;
  data: Record<string, any>;
}
import { Observable, of, from, defer } from 'rxjs';
import { finalize, switchMap, tap } from 'rxjs/operators';
import { BaseDocument, DocStatus } from '../models/base-document.model';
import { NotificationService } from '../services/notification.service';
import { AuthService } from '../auth/auth.service';
import { CompanyType } from '../models/company.model';
import { LoadingService } from './loading.service';

@Injectable({
  providedIn: 'root',
})
export abstract class BaseService<T extends BaseDocument> {
  protected collection;

  protected firestore: Firestore = inject(Firestore);
  protected notificationService: NotificationService = inject(NotificationService);
  protected authService: AuthService = inject(AuthService);
  protected loadingService: LoadingService = inject(LoadingService);

  constructor(protected collectionName: string) {
    this.collection = collection(this.firestore, this.collectionName);
  }

  getAll(): Observable<T[]> {
    return defer(() => {
      this.loadingService.show();
      let firstEmissionSeen = false;
      const finishOnce = () => {
        if (!firstEmissionSeen) {
          firstEmissionSeen = true;
          this.loadingService.hide();
        }
      };

      return this.authService.userProfileState$.pipe(
        switchMap((userProfile) => {
          if (!userProfile || !userProfile.companyId) {
            return of([]); // If no user or company, return empty array.
          }

          if (userProfile.companyType === CompanyType.PLANNING) {
            // User is in a PLANNING company, so fetch docs for all related DMCs.
            const companiesCollection = collection(this.firestore, 'companies');
            const planningQuery = query(
              companiesCollection,
              where('planningCompanyId', '==', userProfile.companyId),
            );

            return from(getDocs(planningQuery)).pipe(
              switchMap((snapshot) => {
                const dmcCompanyIds = snapshot.docs.map((doc) => doc.id);
                // Also include the planning company's own documents.
                const allCompanyIds = [userProfile.companyId, ...dmcCompanyIds];

                if (allCompanyIds.length === 0) {
                  return of([]);
                }

                const finalQuery = query(this.collection, where('companyId', 'in', allCompanyIds));
                return collectionData(finalQuery, { idField: 'id' }) as Observable<T[]>;
              }),
            );
          } else {
            // For all other company types, fetch docs for their own companyId.
            const q = query(this.collection, where('companyId', '==', userProfile.companyId));
            return collectionData(q, { idField: 'id' }) as Observable<T[]>;
          }
        }),
        tap({ next: finishOnce, error: finishOnce }),
        finalize(finishOnce),
      );
    });
  }

  get(id: string): Observable<T> {
    return defer(() => {
      this.loadingService.show();
      let firstEmissionSeen = false;
      const finishOnce = () => {
        if (!firstEmissionSeen) {
          firstEmissionSeen = true;
          this.loadingService.hide();
        }
      };

      const docRef = doc(this.firestore, this.collectionName, id);
      return (docData(docRef, { idField: 'id' }) as Observable<T>).pipe(
        tap({ next: finishOnce, error: finishOnce }),
        finalize(finishOnce),
      );
    });
  }

  async add(item: T) {
    this.loadingService.show();
    try {
      const userProfile = this.authService.currentUserProfile;
      if (!userProfile) throw new Error('User not logged in or profile not loaded');

      const newDoc = {
        ...item,
        createdAt: new Date(),
        updatedAt: new Date(),
        documentStatus: DocStatus.ACTIVE,
        createdBy: userProfile.id,
        createdByName: userProfile.displayName,
        updatedBy: userProfile.id,
        updatedByName: userProfile.displayName,
        companyId: userProfile.companyId,
        companyName: userProfile.companyName,
      };
      return await addDoc(this.collection, newDoc as any);
    } catch (error) {
      console.error(`Error adding document to ${this.collectionName}:`, error);
      this.notificationService.showError('Failed to save the new item.');
      throw error;
    } finally {
      this.loadingService.hide();
    }
  }

  async update(id: string, item: Partial<T>) {
    this.loadingService.show();
    try {
      const userProfile = this.authService.currentUserProfile;
      if (!userProfile) throw new Error('User not logged in or profile not loaded');

      const docRef = doc(this.firestore, this.collectionName, id);
      const updatedDoc = {
        ...item,
        updatedAt: new Date(),
        updatedBy: userProfile.id,
        updatedByName: userProfile.displayName,
      };
      return await updateDoc(docRef, updatedDoc);
    } catch (error) {
      console.error(`Error updating document in ${this.collectionName}:`, error);
      this.notificationService.showError('Failed to update the item.');
      throw error;
    } finally {
      this.loadingService.hide();
    }
  }

  // --- Batched writes: build several writes, then commit them all or none ---

  /** A reference with a new auto id, e.g. to link documents before they are written. */
  newRef(): DocumentReference {
    return doc(this.collection);
  }

  ref(id: string): DocumentReference {
    return doc(this.firestore, this.collectionName, id);
  }

  /** A document of another collection, for batches that span collections. */
  protected refIn(collectionName: string, id: string): DocumentReference {
    return doc(this.firestore, collectionName, id);
  }

  /** A create of `item` with the same audit and company fields add() sets. */
  createOp(item: Partial<T>, ref: DocumentReference = this.newRef()): BatchWriteOp {
    const userProfile = this.requireProfile();
    const { id, ...data } = item as Partial<T> & { id?: string };
    return {
      kind: 'set',
      ref,
      data: {
        ...data,
        createdAt: new Date(),
        updatedAt: new Date(),
        documentStatus: DocStatus.ACTIVE,
        createdBy: userProfile.id,
        createdByName: userProfile.displayName,
        updatedBy: userProfile.id,
        updatedByName: userProfile.displayName,
        companyId: userProfile.companyId,
        companyName: userProfile.companyName,
      },
    };
  }

  /** An update of `item` with the same audit fields update() sets. */
  updateOp(id: string, item: Partial<T> | Record<string, unknown>): BatchWriteOp {
    const userProfile = this.requireProfile();
    const { id: _ignored, ...data } = item as Record<string, unknown>;
    return {
      kind: 'update',
      ref: this.ref(id),
      data: {
        ...data,
        updatedAt: new Date(),
        updatedBy: userProfile.id,
        updatedByName: userProfile.displayName,
      },
    };
  }

  /**
   * Writes all operations atomically (max 500): either every document is
   * saved or none is. Shows the same loader and error message as the
   * single-document methods.
   */
  async commitBatch(ops: BatchWriteOp[]): Promise<void> {
    if (ops.length === 0) return;
    if (ops.length > 500) throw new Error(`Too many changes at once (${ops.length}, max 500).`);
    this.loadingService.show();
    try {
      const batch = writeBatch(this.firestore);
      for (const op of ops) {
        if (op.kind === 'set') batch.set(op.ref, op.data);
        else if (op.kind === 'delete') batch.delete(op.ref);
        else batch.update(op.ref, op.data);
      }
      await batch.commit();
    } catch (error) {
      console.error('Error committing batch:', error);
      this.notificationService.showError('Saving failed; nothing was saved.');
      throw error;
    } finally {
      this.loadingService.hide();
    }
  }

  private requireProfile() {
    const userProfile = this.authService.currentUserProfile;
    if (!userProfile) throw new Error('User not logged in or profile not loaded');
    return userProfile;
  }

  async delete(id: string) {
    this.loadingService.show();
    try {
      const docRef = doc(this.firestore, this.collectionName, id);
      return await deleteDoc(docRef);
    } catch (error) {
      console.error(`Error deleting document from ${this.collectionName}:`, error);
      this.notificationService.showError('Failed to delete the item.');
      throw error;
    } finally {
      this.loadingService.hide();
    }
  }

  async set(id: string, data: Partial<T>): Promise<void> {
    this.loadingService.show();
    try {
      const userProfile = this.authService.currentUserProfile;
      if (!userProfile) throw new Error('User not logged in or profile not loaded');

      const documentRef = doc(this.firestore, `${this.collectionName}/${id}`);

      const newDoc = {
        ...data,
        createdAt: new Date(),
        updatedAt: new Date(),
        documentStatus: DocStatus.ACTIVE,
        createdBy: userProfile.id,
        createdByName: userProfile.displayName,
        updatedBy: userProfile.id,
        updatedByName: userProfile.displayName,
        companyId: userProfile.companyId,
        companyName: userProfile.companyName,
      };
      return await await setDoc(documentRef, newDoc, { merge: true });
    } catch (error) {
      console.error(`Error adding document to ${this.collectionName}:`, error);
      this.notificationService.showError('Failed to save the new item.');
      throw error;
    } finally {
      this.loadingService.hide();
    }
  }
}
