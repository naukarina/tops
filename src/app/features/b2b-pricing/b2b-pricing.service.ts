import { Injectable, inject } from '@angular/core';
import { Functions, httpsCallable } from '@angular/fire/functions';

export interface B2bHotelMarket {
  id: number;
  country: string;
  currency: string;
}

export interface B2bHotel {
  externalHotelId: string;
  name: string;
  markets: B2bHotelMarket[];
}

export interface B2bHotelsResponse {
  // Country codes the partner's merchant operates in
  countries: string[];
  hotels: B2bHotel[];
}

// Formats are documented in docs/b2b-api.md
export interface B2bPricesResponse {
  markets: { marketId: number | null; currency: string | null; offers: any[] }[];
}

// The merchant is resolved server-side from the signed-in partner account,
// so none of these calls take a merchant argument.
@Injectable({ providedIn: 'root' })
export class B2bPricingService {
  private functions = inject(Functions);

  async getHotels(): Promise<B2bHotelsResponse> {
    const fn = httpsCallable(this.functions, 'b2bGetHotelsProxy');
    const result = await fn({});
    return result.data as B2bHotelsResponse;
  }

  async getPrices(payload: {
    externalHotelId: string;
    startDate: string;
    endDate: string;
    roomCandidates: any[];
  }): Promise<B2bPricesResponse> {
    const fn = httpsCallable(this.functions, 'b2bGetPricesProxy');
    const result = await fn(payload);
    return result.data as B2bPricesResponse;
  }
}
