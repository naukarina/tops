import { Component, Inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';

import { Item } from '../../items/models/item.model';
import { itemCostOn } from '../../reservations/utils/item-choice.util';

const KEEP = '__keep';
const NONE = '__none';

export interface ItemChoiceDialogSlot {
  virtual: Item;
  options: Item[];
  current: string | null | 'MIXED'; // chosen item id, none, or different across the selection
  appliesTo: number; // how many of the reservations contain this virtual item
}

export interface ItemChoiceDialogData {
  reservationCount: number;
  serviceDate: Date | null; // for showing option costs
  baseCurrency: string;
  slots: ItemChoiceDialogSlot[];
}

/** Virtual item id → chosen item (null = clear). Only slots the user changed are included. */
export type ItemChoiceDialogResult = Map<string, Item | null>;

@Component({
  selector: 'app-item-choice-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatSelectModule],
  template: `
    <h2 mat-dialog-title>Choose items</h2>
    <mat-dialog-content>
      <p class="hint">
        {{ data.reservationCount > 1 ? data.reservationCount + ' reservations: ' : '' }}pick the real item for each
        virtual item of the product. It decides the supplier and the actual cost.
      </p>
      @for (slot of data.slots; track slot.virtual.id) {
        <div class="slot">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="full">
            <mat-label>
              {{ slot.virtual.name }}{{ data.reservationCount > 1 ? ' (' + slot.appliesTo + ' of ' + data.reservationCount + ')' : '' }}
            </mat-label>
            <mat-select [(ngModel)]="values[slot.virtual.id]">
              @if (data.reservationCount > 1) {
                <mat-option [value]="KEEP">{{ slot.current === 'MIXED' ? 'Leave as is (different choices)' : 'Leave as is' }}</mat-option>
              }
              <mat-option [value]="NONE">Not chosen</mat-option>
              @for (o of slot.options; track o.id) {
                <mat-option [value]="o.id">
                  {{ o.name }} · {{ o.partnerName }}{{ cost(o) !== null ? ' · ' + data.baseCurrency + ' ' + cost(o) : '' }}
                </mat-option>
              }
            </mat-select>
          </mat-form-field>
          @if (slot.options.length === 0) {
            <div class="no-options">No real items are linked to "{{ slot.virtual.name }}" yet (Items → Option for virtual item).</div>
          }
        </div>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="button" (click)="save()">Save</button>
    </mat-dialog-actions>
  `,
  styles: [
    `.hint { margin: 0 0 12px; color: #5f6368; }
     .slot { margin-bottom: 12px; min-width: min(520px, 80vw); }
     .full { width: 100%; }
     .no-options { font-size: 12px; color: #e65100; }`,
  ],
})
export class ItemChoiceDialogComponent {
  readonly KEEP = KEEP;
  readonly NONE = NONE;
  values: Record<string, string> = {};

  constructor(
    private dialogRef: MatDialogRef<ItemChoiceDialogComponent, ItemChoiceDialogResult>,
    @Inject(MAT_DIALOG_DATA) public data: ItemChoiceDialogData,
  ) {
    for (const slot of data.slots) {
      this.values[slot.virtual.id] =
        slot.current === 'MIXED' || (data.reservationCount > 1 && slot.current === null)
          ? KEEP
          : (slot.current ?? NONE);
    }
  }

  cost(item: Item): number | null {
    return itemCostOn(item, this.data.serviceDate);
  }

  save(): void {
    const result: ItemChoiceDialogResult = new Map();
    for (const slot of this.data.slots) {
      const value = this.values[slot.virtual.id];
      if (value === KEEP || value === (slot.current ?? NONE)) continue;
      result.set(slot.virtual.id, value === NONE ? null : (slot.options.find((o) => o.id === value) ?? null));
    }
    this.dialogRef.close(result);
  }
}
