import { Injectable } from '@angular/core';
import { DocumentReference, collectionData, limit, query, where } from '@angular/fire/firestore';
import { Observable, of } from 'rxjs';
import { filter, map, switchMap, take } from 'rxjs/operators';
import { Guest } from '../models/guest.model';
import { BaseService, BatchWriteOp } from '@core/services/base.service';
import { matchesSearch, searchKeyFor, searchKeys } from '@core/utils/search-keys';

/** How many guests one search reads at most. */
const SEARCH_LIMIT = 50;

@Injectable({
  providedIn: 'root',
})
export class GuestService extends BaseService<Guest> {
  constructor() {
    super('guests');
  }

  /**
   * Guests whose name or file ref has words starting with what was typed
   * ("nico", "nicodeme vit", "KR123"). Reads at most 50, never the whole collection.
   * Uses `searchKeys` (set on every save; old guests: scripts/kreola-import/backfill-guest-search.mjs).
   */
  search(typed: string): Observable<Guest[]> {
    return this.searchCapped(typed).pipe(map(({ guests }) => guests));
  }

  /** Same search, telling when the limit was reached: more guests may match than the ones returned. */
  searchCapped(typed: string): Observable<{ guests: Guest[]; capped: boolean }> {
    const key = searchKeyFor(typed);
    if (!key) return of({ guests: [], capped: false });
    return this.authService.userProfileState$.pipe(
      filter((profile) => !!profile?.companyId),
      take(1),
      switchMap((profile) => {
        const q = query(
          this.collection,
          where('companyId', '==', profile!.companyId),
          where('searchKeys', 'array-contains', key),
          limit(SEARCH_LIMIT),
        );
        return collectionData(q, { idField: 'id' }) as Observable<Guest[]>;
      }),
      map((found) => ({
        guests: found.filter((g) => matchesSearch(typed, g.name, g.fileRef)),
        capped: found.length >= SEARCH_LIMIT,
      })),
    );
  }

  // Every write keeps searchKeys in step with the name and file ref.

  override add(item: Guest) {
    return super.add(withSearchKeys(item) as Guest);
  }

  override update(id: string, item: Partial<Guest>) {
    return super.update(id, withSearchKeys(item));
  }

  override createOp(item: Partial<Guest>, ref?: DocumentReference): BatchWriteOp {
    return super.createOp(withSearchKeys(item), ref);
  }

  override updateOp(id: string, item: Partial<Guest> | Record<string, unknown>): BatchWriteOp {
    return super.updateOp(id, withSearchKeys(item as Partial<Guest>));
  }
}

/** Adds searchKeys when the write sets the name (a partial write without it leaves them as they are). */
function withSearchKeys<T extends Partial<Guest>>(item: T): T & { searchKeys?: string[] } {
  if (!('name' in item)) return item;
  return { ...item, searchKeys: searchKeys(item.name, item.fileRef) };
}
