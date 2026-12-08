import { BaseDocument } from '../../../core/models/base-document.model';
import { Region } from '../../../core/models/location.model';

/** A place an employee is picked up from or dropped at, e.g. "Home" or "Office". */
export interface EmployeeAddress {
  label: string; // e.g. 'Home', 'Office'
  address: string; // used as the pickup / drop-off location of a staff transfer
  region: Region | null; // helps planning group transfers by area
  isDefault: boolean; // offered first when creating a staff transfer
}

/**
 * A member of staff of the company. Not every employee has a TOPS account:
 * `userId` links the ones who do. Staff transfers refer to employees by id.
 */
export interface Employee extends BaseDocument {
  name: string;
  phone: string | null;
  email: string | null;
  jobTitle: string | null; // e.g. 'Sales rep', 'Reservations'
  userId: string | null; // users/{uid} when the employee has a TOPS account
  addresses: EmployeeAddress[];
  isActive: boolean; // inactive employees are not offered for new staff transfers
  remarks: string | null;
}

/** The address offered first: the default one, else the first. */
export function defaultAddress(employee: Employee | null | undefined): EmployeeAddress | null {
  const list = employee?.addresses ?? [];
  return list.find((a) => a.isDefault) ?? list[0] ?? null;
}

/** "Label – address", as shown in pickers. */
export function addressLabel(a: EmployeeAddress): string {
  return a.label ? `${a.label} – ${a.address}` : a.address;
}
