import { Component, Input, inject } from '@angular/core';
import { CommonModule, NgComponentOutlet } from '@angular/common';

import { Product } from '../../features/products/models/product.model';
import { ExtensionService } from './extension.service';

/** Renders the product edit sections contributed by enabled extensions. */
@Component({
  selector: 'app-product-extension-panels',
  standalone: true,
  imports: [CommonModule, NgComponentOutlet],
  template: `
    @for (panel of panels$ | async; track panel.key) {
      <ng-container *ngComponentOutlet="panel.component; inputs: { product: product }" />
    }
  `,
})
export class ProductExtensionPanelsComponent {
  @Input({ required: true }) product!: Product;

  panels$ = inject(ExtensionService).productPanels$;
}
