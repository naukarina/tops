import { Injectable } from '@angular/core';
import { Timestamp, collectionData, getDocs, query, where } from '@angular/fire/firestore';
import { Observable, firstValueFrom, of } from 'rxjs';
import { filter, map, switchMap, take } from 'rxjs/operators';

import { BaseService, BatchWriteOp } from '../../../core/services/base.service';
import { Flight, FlightDirection, FlightDraft, Weekday } from '../models/flight.model';
import { flightKey } from '../utils/flight-schedule-parser';

const BATCH_SIZE = 450; // Firestore allows 500 writes per batch

function dayStart(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export interface ImportSummary {
  written: number;
  removed: number;
}

@Injectable({ providedIn: 'root' })
export class FlightService extends BaseService<Flight> {
  constructor() {
    super('flights');
  }

  /**
   * Flights operating on `date` in one direction, sorted by time. Queries one
   * weekday (equality filters only, no composite index) and checks the
   * validity period here.
   */
  getForDay(date: Date, direction: FlightDirection): Observable<Flight[]> {
    const day = dayStart(date);
    return this.authService.userProfileState$.pipe(
      filter((p) => !!p?.companyId),
      take(1),
      switchMap((profile) => {
        const q = query(
          this.collection,
          where('companyId', '==', profile!.companyId),
          where('direction', '==', direction),
          where('weekday', '==', day.getDay() as Weekday),
        );
        return collectionData(q, { idField: 'id' }) as Observable<Flight[]>;
      }),
      map((flights) =>
        flights
          .filter((f) => f.validFrom.toDate() <= day && f.validTo.toDate() >= day)
          .sort((a, b) => a.time.localeCompare(b.time) || a.flightNumber.localeCompare(b.flightNumber)),
      ),
    );
  }

  /** Every flight of one season (for the list page). */
  getBySeason(season: string): Observable<Flight[]> {
    return this.authService.userProfileState$.pipe(
      filter((p) => !!p?.companyId),
      take(1),
      switchMap((profile) =>
        collectionData(
          query(this.collection, where('companyId', '==', profile!.companyId), where('season', '==', season)),
          { idField: 'id' },
        ) as Observable<Flight[]>,
      ),
    );
  }

  /** Seasons present, newest first. */
  async seasons(): Promise<string[]> {
    const all = await firstValueFrom(this.getAll());
    return [...new Set(all.map((f) => f.season))].sort().reverse();
  }

  /**
   * Imports a season's schedule. Flights get a stable id (season, direction,
   * weekday, number, time, start date), so importing an updated schedule
   * overwrites matching flights; imported flights of that season that are no
   * longer in the file are removed. Flights added by hand are kept.
   * Written in batches of 450, so a very large import is not all-or-nothing.
   */
  async importSeason(season: string, drafts: FlightDraft[]): Promise<ImportSummary> {
    const profile = this.authService.currentUserProfile;
    if (!profile?.companyId) throw new Error('User not logged in or profile not loaded');

    const ids = new Set<string>();
    const ops: BatchWriteOp[] = [];
    for (const d of drafts) {
      const id = `${profile.companyId}_${flightKey(d)}`;
      if (ids.has(id)) continue; // exact duplicate line in the file
      ids.add(id);
      ops.push(this.createOp(this.toData(d), this.ref(id)));
    }

    const existing = await getDocs(
      query(this.collection, where('companyId', '==', profile.companyId), where('season', '==', season)),
    );
    let removed = 0;
    for (const doc of existing.docs) {
      if (!ids.has(doc.id) && doc.get('source') === 'IMPORT') {
        ops.push({ kind: 'delete', ref: doc.ref, data: {} });
        removed++;
      }
    }

    for (let i = 0; i < ops.length; i += BATCH_SIZE) {
      await this.commitBatch(ops.slice(i, i + BATCH_SIZE));
    }
    return { written: ids.size, removed };
  }

  async saveFlight(existing: Flight | null, draft: FlightDraft): Promise<void> {
    const data = this.toData(draft);
    await this.commitBatch([existing ? this.updateOp(existing.id, data) : this.createOp(data)]);
  }

  async deleteFlights(flights: Flight[]): Promise<void> {
    const ops: BatchWriteOp[] = flights.map((f) => ({ kind: 'delete', ref: this.ref(f.id), data: {} }));
    for (let i = 0; i < ops.length; i += BATCH_SIZE) await this.commitBatch(ops.slice(i, i + BATCH_SIZE));
  }

  private toData(d: FlightDraft): Partial<Flight> {
    return {
      ...d,
      validFrom: Timestamp.fromDate(dayStart(d.validFrom)),
      validTo: Timestamp.fromDate(dayStart(d.validTo)),
    };
  }
}
