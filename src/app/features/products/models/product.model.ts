import { BaseDocument } from 'src/app/core/models/base-document.model';
import { Timestamp } from '@angular/fire/firestore';
import { ItemCategory, UnitType, TransferType } from '../../items/models/item.model';

export interface ProductValidity {
  from: Timestamp;
  to: Timestamp;
  price: number;
}

export interface Product extends BaseDocument {
  name: string;
  productCategory: ItemCategory;
  unitType: UnitType;
  transferType: TransferType;

  validities?: ProductValidity[];

  vehicleCategoryId?: string;
  vehicleCategoryName?: string;

  itemIds?: string[]; // For linking multiple items if this is a bundle

  salesRepCommission?: number; // percentage
  toCommission?: number; // percentage
  creditCardCommission?: number; // percentage

  // Every create/change/cancel needs supplier confirmation, whatever the date
  // (e.g. executive/premium transfers). Also overrides auto-accept roles.
  alwaysRequiresConfirmation?: boolean;

  // Who plans new reservations of this product, so they skip the dispatch page.
  // Unset = UNASSIGNED (someone decides on the dispatch page).
  defaultFulfillment?: {
    mode: 'SELF' | 'SUPPLIER';
    supplierId?: string | null;
    supplierName?: string | null;
  };
}
