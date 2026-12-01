import { Injectable, Injector, Type, inject } from '@angular/core';
import { Observable, firstValueFrom, from, of } from 'rxjs';
import { Product } from '../../features/products/models/product.model';
import { map, shareReplay, switchMap } from 'rxjs/operators';

import { AuthService } from '../auth/auth.service';
import { CompanyService } from '../services/company.service';
import { CompanyExtensionConfig } from '../models/company.model';
import {
  APP_EXTENSIONS,
  AppExtension,
  DispatchActionHandler,
  ProductPanelComponent,
} from './extension.model';

export interface ActiveExtension {
  extension: AppExtension;
  config: CompanyExtensionConfig;
}

export interface ActiveDispatchAction {
  key: string;
  handler: DispatchActionHandler;
  config: CompanyExtensionConfig;
}

export interface ActiveProductPanel {
  key: string;
  component: ProductPanelComponent;
}

/** Which registered extensions are switched on for the current user's company. */
@Injectable({ providedIn: 'root' })
export class ExtensionService {
  private authService = inject(AuthService);
  private companyService = inject(CompanyService);
  private injector = inject(Injector);
  private registered: AppExtension[] = inject(APP_EXTENSIONS, { optional: true }) ?? [];

  readonly active$: Observable<ActiveExtension[]> = this.authService.userProfileState$.pipe(
    switchMap((profile) =>
      profile?.companyId ? this.companyService.get(profile.companyId) : of(null),
    ),
    map((company) =>
      this.registered
        .map((extension) => ({ extension, config: company?.extensions?.[extension.key] }))
        .filter((e): e is ActiveExtension => !!e.config?.enabled),
    ),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  isEnabled$(key: string): Observable<boolean> {
    return this.active$.pipe(map((active) => active.some((e) => e.extension.key === key)));
  }

  config$(key: string): Observable<CompanyExtensionConfig | null> {
    return this.active$.pipe(
      map((active) => active.find((e) => e.extension.key === key)?.config ?? null),
    );
  }

  /** True when an enabled extension wants new reservations of this product on the Dispatch page. */
  async productNeedsDispatch(product: Product | null): Promise<boolean> {
    if (!product) return false;
    const active = await firstValueFrom(this.active$);
    return active.some((e) => e.extension.productNeedsDispatch?.(product) === true);
  }

  readonly dispatchActions$: Observable<ActiveDispatchAction[]> = this.active$.pipe(
    switchMap((active) =>
      from(
        Promise.all(
          active
            .filter((e) => e.extension.dispatchAction)
            .map(async (e) => ({
              key: e.extension.key,
              handler: this.injector.get(await e.extension.dispatchAction!()) as DispatchActionHandler,
              config: e.config,
            })),
        ),
      ),
    ),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  readonly productPanels$: Observable<ActiveProductPanel[]> = this.active$.pipe(
    switchMap((active) =>
      from(
        Promise.all(
          active
            .filter((e) => e.extension.productPanel)
            .map(async (e) => ({
              key: e.extension.key,
              component: (await e.extension.productPanel!()) as Type<unknown>,
            })),
        ),
      ),
    ),
    shareReplay({ bufferSize: 1, refCount: true }),
  );
}
