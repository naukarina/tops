import { InjectionToken, Provider, Type } from '@angular/core';
import { Routes } from '@angular/router';

import { CompanyExtensionConfig } from '../models/company.model';
import { Reservation } from '../../features/reservations/models/reservation.model';
import { Product } from '../../features/products/models/product.model';

/**
 * Extension points: the only places where optional, customer-specific code
 * (src/app/extensions/*) plugs into the core. The core never imports an
 * extension; extensions register themselves in app.config.ts and are only
 * active for companies that have `companies/{id}.extensions.<key>.enabled`.
 */

export interface DispatchEligibility {
  eligible: boolean;
  reason: string | null; // why not, shown as a tooltip
}

/** An extra action on the Dispatch page, e.g. "Send to ATS". */
export interface DispatchActionHandler {
  readonly label: string;
  readonly icon: string;

  /** Supplier partners handled by this action: hidden from manual supplier assignment. */
  supplierIds(config: CompanyExtensionConfig): string[];

  eligibility(reservation: Reservation, config: CompanyExtensionConfig): Promise<DispatchEligibility>;

  /** Performs the action; returns the success message. Throws with a readable message on failure. */
  run(reservation: Reservation, config: CompanyExtensionConfig): Promise<string>;
}

/** A section an extension adds to the product edit page. Receives the saved product as `product` input. */
export type ProductPanelComponent = Type<unknown>;

export interface AppExtension {
  key: string; // also the key under company.extensions and document.extensions
  label: string;
  description: string;

  dispatchAction?: () => Promise<Type<DispatchActionHandler>>;
  productPanel?: () => Promise<ProductPanelComponent>;

  /**
   * New reservations of this product wait on the Dispatch page instead of
   * going straight to own planning, e.g. because the extension's supplier
   * can plan them (a product paired with an ATS product). Keep it cheap and
   * synchronous: it only looks at the product.
   */
  productNeedsDispatch?: (product: Product) => boolean;

  /** Pages of the extension, mounted under /ext/<key>/ and only reachable when enabled. */
  routes?: Routes;
}

export const APP_EXTENSIONS = new InjectionToken<AppExtension[]>('APP_EXTENSIONS');

/** Registers extensions in app.config.ts. */
export function provideExtensions(...extensions: AppExtension[]): Provider[] {
  return extensions.map((extension) => ({
    provide: APP_EXTENSIONS,
    useValue: extension,
    multi: true,
  }));
}
