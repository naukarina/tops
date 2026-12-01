import { Injectable } from '@angular/core';

import { BaseService } from '../../core/services/base.service';
import { AtsCatalogProduct } from './ats.model';

/** ATS products, per company, that DMC products can be paired with. */
@Injectable({ providedIn: 'root' })
export class AtsCatalogService extends BaseService<AtsCatalogProduct> {
  constructor() {
    super('extAtsCatalog');
  }
}
