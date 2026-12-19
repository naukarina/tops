import { ChangeDetectorRef, Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatAutocompleteModule, MatAutocompleteSelectedEvent } from '@angular/material/autocomplete';
import { MatIconModule } from '@angular/material/icon';
import { Subject, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap, tap } from 'rxjs/operators';

import { searchKeyFor } from '@core/utils/search-keys';
import { Guest } from '../models/guest.model';
import { GuestService } from '../services/guest.service';

/** Header search: finds guests by name or file ref as you type and opens the chosen one. */
@Component({
  selector: 'app-guest-search',
  standalone: true,
  imports: [CommonModule, FormsModule, MatAutocompleteModule, MatIconModule],
  templateUrl: './guest-search.html',
  styleUrl: './guest-search.scss',
})
export class GuestSearchComponent implements OnInit {
  private guestService = inject(GuestService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  // Firestore answers outside Angular's zone: ask for a view update after each one.
  private cdr = inject(ChangeDetectorRef);

  query = '';
  results: Guest[] = [];
  status = '';
  panelWidth = 0;

  private typed$ = new Subject<string>();

  /** The field empties once a guest is opened, so a picked option shows no text. */
  readonly noText = () => '';

  ngOnInit(): void {
    this.typed$
      .pipe(
        map((text) => text.trim()),
        tap((term) => {
          // Never leave the previous guests on offer under a new text: Enter would open the wrong one.
          this.results = [];
          this.status = searchKeyFor(term) ? 'Searching…' : term ? 'Type at least 2 letters' : '';
        }),
        // A cleared field stops the running search at once.
        switchMap((term) => of(term).pipe(debounceTime(term ? 250 : 0))),
        switchMap((term) =>
          (searchKeyFor(term)
            ? this.guestService.searchCapped(term).pipe(catchError(() => of(null)))
            : of(null)
          ).pipe(map((found) => ({ term, found }))),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ term, found }) => {
        if (term !== this.query.trim() || !searchKeyFor(term)) return;
        // Latest arrival first: the guests people are working on.
        this.results = [...(found?.guests ?? [])].sort(
          (a, b) => (b.arrivalDate?.toMillis() ?? 0) - (a.arrivalDate?.toMillis() ?? 0),
        );
        this.status = !found
          ? 'Search failed: try again'
          : found.capped
            ? 'More may match: type the full name or just the file ref'
            : found.guests.length === 0
              ? `No guest matches "${term}"`
              : '';
        this.cdr.markForCheck();
      });
  }

  /** As wide as the field, but on phones wide enough to read a name (never past the screen edge). */
  fitPanel(box: HTMLElement): void {
    const { left, width } = box.getBoundingClientRect();
    this.panelWidth = Math.max(width, Math.min(280, window.innerWidth - left - 8));
  }

  onType(text: string | Guest): void {
    // Picking an option also reports the guest itself here: onPick handles that.
    if (typeof text !== 'string') return;
    this.query = text;
    this.typed$.next(this.query);
  }

  onPick(event: MatAutocompleteSelectedEvent): void {
    const guest = event.option.value as Guest;
    this.clear();
    this.router.navigate(['/guests', 'edit', guest.id]);
  }

  clear(): void {
    this.query = '';
    this.typed$.next('');
  }
}
