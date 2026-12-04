import { BaseDocument } from 'src/app/core/models/base-document.model';
import { Timestamp } from '@angular/fire/firestore';

export enum ItemCategory {
  AIRPORT_TRANSFER = 'AIRPORT TRANSFER',
  INTER_HOTEL_TRANSFER = 'INTER HOTEL TRANSFER',
  EXCURSION_TRANSFER = 'EXCURSION TRANSFER',
  EXCURSION = 'EXCURSION',
  CAR_RENTAL = 'CAR RENTAL',
  RODRIGUES = 'RODRIGUES',
  SHUTTLE = 'SHUTTLE',
  WEDDING = 'WEDDING',
  TRAVELING_STAFF = 'TRAVELING_STAFF',
  ELSE = 'ELSE',
}

export enum UnitType {
  ADULT = 'ADULT',
  INFANT = 'INFANT',
  CHILD = 'CHILD',
  UNIT = 'UNIT',
}

export enum TransferType {
  SIC = 'SIC',
  PRIVATE = 'PRIVATE',
}

export interface ItemValidity {
  from: Timestamp;
  to: Timestamp;
  cost: number;
}

export interface Item extends BaseDocument {
  name: string;
  itemCategory: ItemCategory;
  unitType: UnitType;
  partnerId: string;
  partnerName: string;
  validities?: ItemValidity[];
  vehicleCategoryId?: string;
  vehicleCategoryName?: string;
  // A virtual item is a placeholder in products (cost estimation, e.g. "Lunch").
  // Real items that can stand in for it point to it with virtualItemId
  // (e.g. "Lunch in Chamarel" → "Lunch"); the actual one is chosen per
  // reservation in Operations.
  virtual: boolean;
  virtualItemId?: string | null;
  virtualItemName?: string | null;
  // false: in-house cost (own vehicles, own staff), never on a purchase order.
  // Unset counts as true: the item is bought from its supplier.
  orderFromSupplier?: boolean;
}
