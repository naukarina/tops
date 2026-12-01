import { BaseDocument } from 'src/app/core/models/base-document.model';

export enum CurrencyName {
  MUR = 'MUR',
  USD = 'USD',
  EUR = 'EUR',
  GBP = 'GBP',
  ZAR = 'ZAR',
  AUD = 'AUD',
  CHF = 'CHF',
}

/** Used when a company has no baseCurrency set yet (existing data is in MUR). */
export const DEFAULT_BASE_CURRENCY = CurrencyName.MUR;

/**
 * An exchange rate of the company. The base currency itself needs no entry:
 * its rate is always 1.
 */
export interface Currency extends BaseDocument {
  name: CurrencyName;
  exchangeRate: number; // units of the company's base currency for 1 unit of this currency
  isActive: boolean; // Indicates if the currency is active for use
}

const round2 = (n: number) => Number(n.toFixed(2));

/**
 * Converts an amount in the company's base currency into `target`.
 * Returns the amount unchanged when no rate is known.
 */
export function convertFromBase(
  amount: number,
  target: string | null | undefined,
  baseCurrency: string,
  currencies: Currency[],
): number {
  if (!target || target === baseCurrency) return amount;
  const rate = currencies.find((c) => c.name === target)?.exchangeRate;
  return rate ? round2(amount / rate) : amount;
}

/**
 * Converts an amount in `source` into the company's base currency.
 * Returns the amount unchanged when no rate is known.
 */
export function convertToBase(
  amount: number,
  source: string | null | undefined,
  baseCurrency: string,
  currencies: Currency[],
): number {
  if (!source || source === baseCurrency) return amount;
  const rate = currencies.find((c) => c.name === source)?.exchangeRate;
  return rate ? round2(amount * rate) : amount;
}
