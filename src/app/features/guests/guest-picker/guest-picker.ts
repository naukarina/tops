import { ChangeDetectorRef, Component, DestroyRef, Input, OnInit, forwardRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ControlValueAccessor, FormsModule, NG_VALUE_ACCESSOR } from '@angular/forms';
import { MatAutocompleteModule, MatAutocompleteSelectedEvent } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Subject, firstValueFrom, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap, tap } from 'rxjs/operators';

import { Guest } from '../models/guest.model';
import { GuestService } from '../services/guest.service';
import { searchKeyFor } from '@core/utils/search-keys';

/**
 * Picks a guest by searching Firestore as you type (name or file ref), instead of
 * loading every guest. The value is the guest id.
 */
@Component({
  selector: 'app-guest-picker',
  standalone: true,
  imports: [CommonModule, FormsModule, MatAutocompleteModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => GuestPickerComponent), multi: true }],
  template: `
    <mat-form-field appearance="outline" class="w-100">
      <mat-label>{{ label }}</mat-label>
      <mat-icon matPrefix class="prefix">search</mat-icon>
      <input
        matInput
        [ngModel]="query"
        (ngModelChange)="onType($event)"
        (focus)="$any($event.target).select()"
        (blur)="onBlur()"
        [disabled]="disabled"
        [matAutocomplete]="auto"
        placeholder="Name or file ref"
        autocomplete="off"
      />
      @if (value && !disabled) {
        <button mat-icon-button matSuffix type="button" (click)="clear()" aria-label="Clear guest">
          <mat-icon>close</mat-icon>
        </button>
      }
      <mat-autocomplete #auto="matAutocomplete" (optionSelected)="onPick($event)">
        @for (g of results; track g.id) {
          <mat-option [value]="g">
            <span class="opt">
              <span class="opt-name">{{ g.name }}</span>
              <span class="opt-meta">
                {{ g.tourOperatorName }}
                @if (g.fileRef) { · {{ g.fileRef }} }
                @if (g.arrivalDate) { · arr. {{ g.arrivalDate.toDate() | date: 'dd/MM/yyyy' }} }
              </span>
            </span>
          </mat-option>
        }
        @if (status) {
          <mat-option disabled>{{ status }}</mat-option>
        }
      </mat-autocomplete>
      <mat-hint>Type at least 2 letters of the name or file ref</mat-hint>
    </mat-form-field>
  `,
  styles: [
    `
      .w-100 { width: 100%; }
      .prefix { margin: 0 4px 0 12px; color: #898781; }
      .opt { display: flex; flex-direction: column; line-height: 1.3; padding: 4px 0; }
      .opt-name { font-weight: 500; }
      .opt-meta { font-size: 12px; color: #6c757d; }
    `,
  ],
})
export class GuestPickerComponent implements ControlValueAccessor, OnInit {
  @Input() label = 'Select guest';

  private guestService = inject(GuestService);
  private destroyRef = inject(DestroyRef);
  // Firestore answers outside Angular's zone: ask for a view update after each one.
  private cdr = inject(ChangeDetectorRef);

  value: string | null = null;
  query = '';
  results: Guest[] = [];
  status = '';
  disabled = false;

  /** The name shown for the chosen guest (what the input goes back to on blur). */
  private chosenName = '';
  private typed$ = new Subject<string>();
  private onChange: (v: string | null) => void = () => {};
  private onTouched: () => void = () => {};

  ngOnInit(): void {
    this.typed$
      .pipe(
        map((t) => t.trim()),
        debounceTime(250),
        distinctUntilChanged(),
        tap((t) => {
          this.results = [];
          this.status = searchKeyFor(t) ? 'Searching…' : '';
        }),
        switchMap((t) =>
          (searchKeyFor(t) ? this.guestService.search(t).pipe(catchError(() => of(null))) : of([] as Guest[])).pipe(
            map((guests) => ({ term: t, guests })),
          ),
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ term, guests }) => {
        // A search for text that is no longer in the field (e.g. reverted on blur): ignore it.
        if (term !== this.query.trim()) return;
        if (guests === null) {
          this.results = [];
          this.status = 'Search failed: try again';
          this.cdr.markForCheck();
          return;
        }
        this.results = [...guests].sort((a, b) => (b.arrivalDate?.toMillis() ?? 0) - (a.arrivalDate?.toMillis() ?? 0));
        this.status = searchKeyFor(term) && guests.length === 0 ? `No guest matches "${term}"` : '';
        this.cdr.markForCheck();
      });
  }

  onType(text: string | Guest): void {
    // Picking an option also reports the guest itself here: onPick handles that.
    if (text && typeof text !== 'string') return;
    this.query = text ?? '';
    this.typed$.next(this.query);
  }

  onPick(e: MatAutocompleteSelectedEvent): void {
    const g = e.option.value as Guest;
    this.chosenName = g.name;
    this.query = g.name;
    this.results = [];
    this.set(g.id);
  }

  /** Leaving the field without picking: show the chosen guest again. */
  onBlur(): void {
    this.onTouched();
    setTimeout(() => {
      if (this.query !== this.chosenName) {
        this.query = this.chosenName;
        this.typed$.next('');
      }
    }, 200);
  }

  clear(): void {
    this.chosenName = '';
    this.query = '';
    this.results = [];
    this.typed$.next('');
    this.set(null);
  }

  private set(id: string | null): void {
    if (id === this.value) return;
    this.value = id;
    this.onChange(id);
  }

  // --- ControlValueAccessor ---
  async writeValue(id: string | null): Promise<void> {
    this.value = id || null;
    this.chosenName = '';
    this.query = '';
    if (!this.value) return;
    const guest = await firstValueFrom(this.guestService.get(this.value)).catch(() => null);
    if (guest && this.value === id) {
      this.chosenName = guest.name;
      this.query = guest.name;
      this.cdr.markForCheck();
    }
  }
  registerOnChange(fn: (v: string | null) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(disabled: boolean): void {
    this.disabled = disabled;
  }
}
