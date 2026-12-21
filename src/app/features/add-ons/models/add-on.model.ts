import { BaseDocument } from '../../../core/models/base-document.model';
import { ReservationType } from '../../reservations/models/reservation.model';

/**
 * Add-ons are extras attached to a service line (reservation) of a sales
 * order: water bottles, garlands, porter fee, baby seat… They are an
 * operational instruction for the supplier and a supplier cost:
 *
 * - shown in Planning (driver sheet too) and on the Airport desk,
 * - ordered from the supplier on the purchase order of the reservation,
 * - never part of the sales order total. When the tour operator must pay for
 *   one, add a separate billing line with its selling price.
 *
 * For now the list is kept here (Add-ons module). Later it will come from the
 * ATS app via its API; `code` is the key both sides share.
 */
export enum AddOnQtyRule {
  PER_PERSON = 'PER_PERSON', // adults + children of the reservation (infants excluded)
  PER_BOOKING = 'PER_BOOKING', // always 1
  MANUAL = 'MANUAL', // entered on the reservation, e.g. number of baby seats
}

export const ADD_ON_QTY_RULE_LABELS: Record<AddOnQtyRule, string> = {
  [AddOnQtyRule.PER_PERSON]: 'Per person (no infants)',
  [AddOnQtyRule.PER_BOOKING]: 'Per booking',
  [AddOnQtyRule.MANUAL]: 'Entered per booking',
};

export interface AddOn extends BaseDocument {
  code: string; // stable key, e.g. GARLAND; shared with ATS
  name: string; // the wording shown in planning, airport and on the purchase order
  // Who supplies it. null: the supplier that carries out the reservation
  // (fulfillment supplier, e.g. the transfer company).
  partnerId: string | null;
  partnerName: string | null;
  unitCost: number; // base currency, VAT inclusive like item costs; 0 = nothing to order
  qtyRule: AddOnQtyRule;
  reservationTypes: ReservationType[]; // the service lines it is offered on
  defaultOn: boolean; // preselected on new service lines
  active: boolean; // inactive add-ons stay on existing reservations but are no longer offered
  order: number;
  remarks: string | null; // internal note, e.g. "Charge the TO with 'Baby Seat Apt Per Way'"
}

/**
 * The add-on as booked on a reservation: a snapshot taken when the line is
 * saved, so later changes to the add-on (cost, name) do not change it.
 */
export interface ReservationAddOn {
  addOnId: string;
  code: string;
  name: string;
  qty: number;
  unitCost: number;
  partnerId: string | null; // null: the reservation's fulfillment supplier
  partnerName: string | null;
}
