import { Component, Input, OnInit, forwardRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ControlValueAccessor, FormsModule, NG_VALUE_ACCESSOR } from '@angular/forms';
import { MatAutocompleteModule, MatAutocompleteSelectedEvent } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

/** [name, category, tags] — built from Google's Material Symbols metadata, most used first. */
type IconEntry = [string, string, string];

let iconList: Promise<IconEntry[]> | null = null;

/** The Material Symbols names (public/material-symbols.json), loaded once. */
function loadIcons(): Promise<IconEntry[]> {
  iconList ??= fetch('material-symbols.json')
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => {
      iconList = null; // try again next time
      return [];
    });
  return iconList;
}

const MAX_RESULTS = 60;

/**
 * A Material Symbols icon name with a live preview: type a name or a keyword
 * ("car", "money", "staff") and pick from the matching icons.
 */
@Component({
  selector: 'app-icon-picker',
  standalone: true,
  imports: [CommonModule, FormsModule, MatAutocompleteModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule],
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => IconPickerComponent), multi: true }],
  template: `
    <mat-form-field appearance="outline" class="w-100">
      <mat-label>{{ label }}</mat-label>
      <mat-icon matPrefix class="preview" [class.unknown]="value && !isKnown(value)">
        {{ value && isKnown(value) ? value : 'help' }}
      </mat-icon>
      <input
        matInput
        [ngModel]="query"
        (ngModelChange)="onType($event)"
        (blur)="onBlur()"
        [disabled]="disabled"
        [matAutocomplete]="auto"
        placeholder="Search: car, money, people…"
        autocomplete="off"
      />
      @if (value && !disabled) {
        <button mat-icon-button matSuffix type="button" (click)="clear()" aria-label="Clear icon">
          <mat-icon>close</mat-icon>
        </button>
      }
      <mat-autocomplete #auto="matAutocomplete" (optionSelected)="onPick($event)" class="icon-picker-panel">
        @for (i of results; track i[0]) {
          <mat-option [value]="i[0]">
            <span class="opt">
              <mat-icon>{{ i[0] }}</mat-icon>
              <span class="opt-name">{{ i[0] }}</span>
              @if (i[1]) {
                <span class="opt-cat">{{ i[1] }}</span>
              }
            </span>
          </mat-option>
        }
        @if (loaded && results.length === 0) {
          <mat-option disabled>No icon matches "{{ query }}"</mat-option>
        }
      </mat-autocomplete>
      @if (value && loaded && !isKnown(value)) {
        <mat-hint class="warn">"{{ value }}" is not a Material Symbols icon: pick one from the list</mat-hint>
      } @else {
        <mat-hint>{{ hint }}</mat-hint>
      }
    </mat-form-field>
  `,
  styles: [
    `
      .w-100 { width: 100%; }
      .preview { margin: 0 8px 0 12px; color: #1a1a1a; }
      .preview.unknown { color: #b3261e; }
      .opt { display: flex; align-items: center; gap: 12px; }
      .opt-name { font-family: monospace; font-size: 13px; }
      .opt-cat { margin-left: auto; font-size: 12px; color: #898781; }
      .warn { color: #b3261e; }
    `,
  ],
})
export class IconPickerComponent implements ControlValueAccessor, OnInit {
  @Input() label = 'Icon';
  @Input() hint = 'Material Symbols — type a name or a keyword';

  value: string | null = null;
  query = '';
  results: IconEntry[] = [];
  loaded = false;
  disabled = false;

  private icons: IconEntry[] = [];
  private names = new Set<string>();
  private onChange: (v: string | null) => void = () => {};
  onTouched: () => void = () => {};

  async ngOnInit(): Promise<void> {
    this.icons = await loadIcons();
    this.names = new Set(this.icons.map((i) => i[0]));
    this.loaded = this.icons.length > 0;
    this.filter();
  }

  isKnown(name: string): boolean {
    return !this.loaded || this.names.has(name);
  }

  onType(text: string): void {
    this.query = text ?? '';
    const name = this.query.trim().toLowerCase().replace(/\s+/g, '_');
    // A typed exact name counts straight away; otherwise keep the last picked value.
    if (this.names.has(name) || !name) this.set(name || null);
    this.filter();
  }

  /** Leaving the field: text that is not an icon goes back to the chosen icon (picking from the list blurs too, so wait for it). */
  onBlur(): void {
    this.onTouched();
    setTimeout(() => {
      if (this.query !== (this.value ?? '') && !this.names.has(this.query.trim())) {
        this.query = this.value ?? '';
        this.filter();
      }
    }, 200);
  }

  onPick(e: MatAutocompleteSelectedEvent): void {
    this.query = e.option.value;
    this.set(e.option.value);
    this.filter();
  }

  clear(): void {
    this.query = '';
    this.set(null);
    this.filter();
  }

  private set(v: string | null): void {
    if (v === this.value) return;
    this.value = v;
    this.onChange(v);
  }

  /** Name matches first (exact, then starts with, then contains), then tag/category matches. */
  private filter(): void {
    const q = this.query.trim().toLowerCase();
    if (!q || q === this.value) {
      this.results = this.icons.slice(0, MAX_RESULTS);
      return;
    }
    const words = q.split(/[\s_]+/).filter(Boolean);
    const scored: [number, number, IconEntry][] = [];
    this.icons.forEach((icon, rank) => {
      const [name, cat, tags] = icon;
      let score: number;
      if (name === q.replace(/\s+/g, '_')) score = 0;
      else if (name.startsWith(words[0])) score = 1;
      else if (words.every((w) => name.includes(w))) score = 2;
      else if (words.every((w) => tags.includes(w) || cat.toLowerCase().includes(w) || name.includes(w))) score = 3;
      else return;
      scored.push([score, rank, icon]);
    });
    scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    this.results = scored.slice(0, MAX_RESULTS).map((s) => s[2]);
  }

  // --- ControlValueAccessor ---
  writeValue(v: string | null): void {
    this.value = v || null;
    this.query = v ?? '';
    this.filter();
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
