import { Injectable, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { distinctUntilChanged, map, shareReplay, switchMap } from 'rxjs/operators';

import { AuthService } from '../auth/auth.service';
import { Company } from '../models/company.model';
import { CurrencyName, DEFAULT_BASE_CURRENCY } from '../models/currency.model';
import { CompanyService } from './company.service';

/** The current user's company document and the settings derived from it. */
@Injectable({ providedIn: 'root' })
export class CompanySettingsService {
  private authService = inject(AuthService);
  private companyService = inject(CompanyService);

  private latestBaseCurrency: CurrencyName = DEFAULT_BASE_CURRENCY;

  readonly company$: Observable<Company | null> = this.authService.userProfileState$.pipe(
    map((profile) => profile?.companyId ?? null),
    distinctUntilChanged(),
    switchMap((companyId) => (companyId ? this.companyService.get(companyId) : of(null))),
    shareReplay({ bufferSize: 1, refCount: false }),
  );

  readonly baseCurrency$: Observable<CurrencyName> = this.company$.pipe(
    map((company) => company?.baseCurrency ?? DEFAULT_BASE_CURRENCY),
    distinctUntilChanged(),
    shareReplay({ bufferSize: 1, refCount: false }),
  );

  constructor() {
    // Keep a synchronous copy for code that cannot wait (e.g. CSV import defaults).
    this.baseCurrency$.subscribe((currency) => (this.latestBaseCurrency = currency));
  }

  /** Last known base currency; MUR until the company document has loaded. */
  get baseCurrency(): CurrencyName {
    return this.latestBaseCurrency;
  }
}
