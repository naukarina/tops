import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { map } from 'rxjs/operators';
import Papa from 'papaparse';

import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTableModule } from '@angular/material/table';

import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import { NotificationService } from '../../../core/services/notification.service';
import { AtsCatalogService } from '../ats-catalog.service';
import { AtsCatalogProduct } from '../ats.model';

interface CatalogCsvRow {
  id?: string;
  code?: string;
  name?: string;
  active?: string;
}

/**
 * The ATS products DMC products can be paired with. Filled from a CSV export
 * of ATS's products for now (columns: id, code, name, active); later synced
 * from the ATS API. Using the legacy ATS product id as `id` keeps the old
 * productAtsId links valid for the migration.
 */
@Component({
  selector: 'app-ats-catalog-page',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule, MatTableModule, ListPageComponent],
  templateUrl: './ats-catalog-page.html',
  styleUrls: ['./ats-catalog-page.scss'],
})
export class AtsCatalogPageComponent {
  private catalogService = inject(AtsCatalogService);
  private notificationService = inject(NotificationService);

  readonly columns = ['code', 'name', 'active'];
  importing = false;
  log: string[] = [];

  catalog$ = this.catalogService
    .getAll()
    .pipe(map((items) => [...items].sort((a, b) => a.name.localeCompare(b.name))));

  onFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    Papa.parse<CatalogCsvRow>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase(),
      complete: (result) => this.import(result.data),
      error: (err) => this.notificationService.showError(`Could not read the CSV: ${err.message}`),
    });
  }

  private async import(rows: CatalogCsvRow[]): Promise<void> {
    this.importing = true;
    this.log = [];
    let saved = 0;
    let skipped = 0;
    try {
      for (const row of rows) {
        const name = row.name?.trim();
        if (!name) {
          skipped++;
          continue;
        }
        const item: Partial<AtsCatalogProduct> = {
          code: row.code?.trim() || null,
          name,
          isActive: !/^(false|0|no|inactive)$/i.test(row.active?.trim() ?? ''),
        };
        const id = row.id?.trim();
        if (id) await this.catalogService.set(id, item);
        else await this.catalogService.add(item as AtsCatalogProduct);
        saved++;
      }
      this.log.push(`${saved} ATS products imported, ${skipped} rows without a name skipped.`);
      this.notificationService.showSuccess(`${saved} ATS products imported.`);
    } catch (error: any) {
      this.log.push(`Stopped after ${saved} products: ${error?.message ?? error}`);
    } finally {
      this.importing = false;
    }
  }
}
