import { Injectable } from '@angular/core';
import { map } from 'rxjs/operators';
import { BaseService } from '../../../core/services/base.service';
import { AddOn } from '../models/add-on.model';

@Injectable({
  providedIn: 'root',
})
export class AddOnService extends BaseService<AddOn> {
  constructor() {
    super('addons');
  }

  /** All add-ons, inactive included, in display order. */
  getSorted() {
    return this.getAll().pipe(
      map((addOns) =>
        [...addOns].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name)),
      ),
    );
  }
}
