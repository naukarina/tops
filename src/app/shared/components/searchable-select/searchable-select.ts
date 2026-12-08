import { Component, OnInit, OnDestroy, Input, forwardRef } from '@angular/core';
import {
  ControlValueAccessor,
  NG_VALUE_ACCESSOR,
  ReactiveFormsModule,
  FormControl,
} from '@angular/forms';
import { CommonModule } from '@angular/common';
import { MatSelectModule } from '@angular/material/select';
import { MatFormFieldModule } from '@angular/material/form-field';
import { NgxMatSelectSearchModule } from 'ngx-mat-select-search';
import { Observable, ReplaySubject, Subject, combineLatest, isObservable, of } from 'rxjs';
import { takeUntil, startWith } from 'rxjs/operators';

@Component({
  selector: 'app-searchable-select',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatSelectModule,
    MatFormFieldModule,
    NgxMatSelectSearchModule,
  ],
  templateUrl: './searchable-select.html',
  styleUrls: ['./searchable-select.scss'],
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => SearchableSelectComponent),
      multi: true,
    },
  ],
})
export class SearchableSelectComponent implements OnInit, OnDestroy, ControlValueAccessor {
  // --- Component Inputs ---
  @Input() label: string = 'Select';
  @Input() options: Observable<any[]> | any[] = [];
  @Input() multiple: boolean = false;
  @Input() searchable: boolean = false;
  @Input() optionValue: string | undefined = undefined; // Property to use for value
  @Input() optionText: string | undefined = undefined; // Property to display
  @Input() disabledValues: any[] = [];
  /** 'dynamic' drops the empty space reserved under the field (for compact grids). */
  @Input() subscriptSizing: 'fixed' | 'dynamic' = 'fixed';

  isDisabled(option: any): boolean {
    if (!this.disabledValues || !Array.isArray(this.disabledValues)) return false;
    return this.disabledValues.includes(this.getOptionValue(option));
  }
  // --- Internal State ---
  // Replaced simple 'value' property with a FormControl to satisfy ngx-mat-select-search
  protected internalControl = new FormControl();

  protected searchCtrl = new FormControl('');
  protected filteredOptions$ = new ReplaySubject<any[]>(1);
  private options$!: Observable<any[]>;
  private _onDestroy = new Subject<void>();

  // --- ControlValueAccessor Functions ---
  onChange = (value: any) => {};
  onTouched = () => {};

  writeValue(value: any): void {
    // Update the internal control without emitting an event to avoid loops
    this.internalControl.setValue(value, { emitEvent: false });
  }

  registerOnChange(fn: any): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: any): void {
    this.onTouched = fn;
  }

  setDisabledState?(isDisabled: boolean): void {
    // No valueChanges: disabling is not a new value (it would report the old/empty value to the form).
    if (isDisabled) this.internalControl.disable({ emitEvent: false });
    else this.internalControl.enable({ emitEvent: false });
  }

  // --- Lifecycle Hooks ---
  ngOnInit(): void {
    // 1. Subscribe to internal control changes to propagate to parent
    this.internalControl.valueChanges.pipe(takeUntil(this._onDestroy)).subscribe((val) => {
      this.onChange(val);
    });

    // 2. Normalize the options input into an observable
    this.options$ = isObservable(this.options) ? this.options : of(this.options || []);

    // 3. Combine options and search to create the filtered list
    // One subscription to the options for the life of the field (not a new one per keystroke).
    combineLatest([this.options$, this.searchCtrl.valueChanges.pipe(startWith(''))])
      .pipe(takeUntil(this._onDestroy))
      .subscribe(([opts, search]) => this.filterOptions(opts, search || ''));
  }

  ngOnDestroy(): void {
    this._onDestroy.next();
    this._onDestroy.complete();
  }

  // --- Internal Methods ---
  private filterOptions(options: any[], search: string) {
    if (!options) {
      this.filteredOptions$.next([]);
      return;
    }
    if (!search) {
      this.filteredOptions$.next(options.slice());
      return;
    }

    const searchLower = search.toLowerCase();
    this.filteredOptions$.next(
      options.filter((option) => {
        const text = this.getOptionText(option) || '';
        return String(text).toLowerCase().includes(searchLower);
      }),
    );
  }

  // --- Template Helper Methods ---
  protected getOptionValue(option: any): any {
    if (this.optionValue) {
      return option[this.optionValue];
    }
    return option;
  }

  protected getOptionText(option: any): string {
    if (this.optionText) {
      return option[this.optionText];
    }
    return option;
  }
}
