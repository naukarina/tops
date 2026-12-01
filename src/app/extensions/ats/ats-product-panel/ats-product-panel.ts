import { Component, Input, OnChanges, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { map } from 'rxjs/operators';

import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';

import { NotificationService } from '../../../core/services/notification.service';
import { Product } from '../../../features/products/models/product.model';
import { ProductService } from '../../../features/products/services/product.service';
import { AtsCatalogService } from '../ats-catalog.service';
import { ATS_EXTENSION_KEY, AtsCatalogProduct, AtsProductPairing, atsPairing } from '../ats.model';

/** "ATS pairing" section on the product edit page. */
@Component({
  selector: 'app-ats-product-panel',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
  ],
  templateUrl: './ats-product-panel.html',
  styleUrls: ['./ats-product-panel.scss'],
})
export class AtsProductPanelComponent implements OnChanges {
  @Input({ required: true }) product!: Product;

  private catalogService = inject(AtsCatalogService);
  private productService = inject(ProductService);
  private notificationService = inject(NotificationService);

  catalog$ = this.catalogService
    .getAll()
    .pipe(
      map((items) =>
        items.filter((i) => i.isActive !== false).sort((a, b) => a.name.localeCompare(b.name)),
      ),
    );

  selectedId: string | null = null;
  saving = false;

  ngOnChanges(): void {
    this.selectedId = atsPairing(this.product)?.atsProductId ?? null;
  }

  get savedId(): string | null {
    return atsPairing(this.product)?.atsProductId ?? null;
  }

  async save(catalog: AtsCatalogProduct[]): Promise<void> {
    const chosen = catalog.find((c) => c.id === this.selectedId) ?? null;
    const pairing: AtsProductPairing | null = chosen
      ? { atsProductId: chosen.id, atsProductCode: chosen.code ?? null, atsProductName: chosen.name }
      : null;

    this.saving = true;
    try {
      const extensions = { ...(this.product.extensions ?? {}) };
      if (pairing) extensions[ATS_EXTENSION_KEY] = pairing;
      else delete extensions[ATS_EXTENSION_KEY];

      await this.productService.update(this.product.id, { extensions });
      this.product = { ...this.product, extensions };
      this.notificationService.showSuccess(pairing ? 'ATS pairing saved.' : 'ATS pairing removed.');
    } finally {
      this.saving = false;
    }
  }
}
