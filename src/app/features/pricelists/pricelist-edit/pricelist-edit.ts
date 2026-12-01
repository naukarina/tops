import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { FormArray, FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { CommonModule } from '@angular/common';

// Material
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatIconModule } from '@angular/material/icon';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDialog, MatDialogModule } from '@angular/material/dialog'; // <-- NEW

// RxJS
import { Observable } from 'rxjs';
import { shareReplay, tap } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

// Shared & Services
import { EditPageComponent } from '../../../shared/components/edit-page/edit-page';
import { SearchableSelectComponent } from '../../../shared/components/searchable-select/searchable-select';
import { PricelistService } from '../services/pricelist.service';
import { Pricelist, PricelistProduct } from '../models/pricelist.model';
import { PartnerService } from '../../partners/services/partner.service';
import { ProductService } from '../../products/services/product.service';
import { ItemService } from '../../items/services/item.service';
import { CurrencyService } from '../../../core/services/currency.service';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { Product } from '../../products/models/product.model';
import { Currency, CurrencyName } from '../../../core/models/currency.model';
import { PricelistProductsDialogComponent } from './pricelist-products-dialog/pricelist-products-dialog';

@Component({
  selector: 'app-pricelist-edit',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    RouterModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatIconModule,
    MatDatepickerModule,
    MatNativeDateModule,
    MatTooltipModule,
    MatDialogModule, // <-- NEW
    EditPageComponent,
    SearchableSelectComponent,
  ],
  templateUrl: './pricelist-edit.html',
  styleUrls: ['./pricelist-edit.scss'],
})
export class PricelistEditComponent implements OnInit {
  private fb = inject(FormBuilder);
  private pricelistService = inject(PricelistService);
  private partnerService = inject(PartnerService);
  private productService = inject(ProductService);
  private itemService = inject(ItemService);
  private currencyService = inject(CurrencyService);
  private companySettings = inject(CompanySettingsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private dialog = inject(MatDialog); // <-- NEW

  pricelistForm!: FormGroup;
  isEditMode = false;
  pricelistId: string | null = null;

  tourOperators$!: Observable<any[]>;
  products$!: Observable<any[]>;
  currencies$!: Observable<Currency[]>;

  private allTourOperators: any[] = [];
  private allProducts: Product[] = [];
  private allItems: any[] = [];
  private allCurrencies: Currency[] = [];

  currencyNames = Object.values(CurrencyName);

  constructor() {
    this.initForm();
  }

  get periodsArray() {
    return this.pricelistForm.get('periods') as FormArray;
  }

  getProductsArray(periodIndex: number) {
    return this.periodsArray.at(periodIndex).get('pricelistProducts') as FormArray;
  }

  ngOnInit(): void {
    this.pricelistId = this.route.snapshot.paramMap.get('id');

    if (this.pricelistId) {
      this.isEditMode = true;
      this.pricelistService
        .get(this.pricelistId)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe((pricelist) => {
          if (pricelist) this.patchForm(pricelist);
        });
    } else {
      this.addPeriod();
    }

    this.itemService
      .getAll()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((items) => (this.allItems = items));

    this.tourOperators$ = this.partnerService.getAll().pipe(
      tap((tos) => {
        this.allTourOperators = tos;
      }),
      shareReplay(1),
    );

    this.products$ = this.productService.getAll().pipe(
      tap((prods) => {
        this.allProducts = prods;
      }),
      shareReplay(1),
    );

    this.currencies$ = this.currencyService.getAll().pipe(
      tap((currs) => {
        this.allCurrencies = currs;
      }),
      shareReplay(1),
    );

    this.tourOperators$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
    this.products$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
    this.currencies$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
  }

  initForm() {
    this.pricelistForm = this.fb.group({
      name: ['', Validators.required],
      currencyName: [CurrencyName.EUR, Validators.required],
      tourOperatorIds: [[]],
      periods: this.fb.array([]),
    });
  }

  addPeriod() {
    let fromDate = new Date();
    let toDate = new Date(fromDate);

    // Default for the very first period: Valid To is 1 year from today MINUS 1 day
    toDate.setFullYear(toDate.getFullYear() + 1);
    toDate.setDate(toDate.getDate() - 1);

    if (this.periodsArray.length > 0) {
      // Get the validityTo of the previous period
      const prevToRaw = this.periodsArray.at(this.periodsArray.length - 1).get('validityTo')?.value;

      if (prevToRaw) {
        // Convert to Date (Handling both JS Date and Firebase Timestamp)
        const prevTo =
          prevToRaw instanceof Date
            ? prevToRaw
            : prevToRaw?.toDate
              ? prevToRaw.toDate()
              : new Date(prevToRaw);

        // Next period starts 1 day after the previous period ends
        fromDate = new Date(prevTo);
        fromDate.setDate(fromDate.getDate() + 1);

        // Next period ends 1 year after it starts MINUS 1 day
        toDate = new Date(fromDate);
        toDate.setFullYear(toDate.getFullYear() + 1);
        toDate.setDate(toDate.getDate() - 1);
      }
    }

    const periodGroup = this.fb.group({
      validityFrom: [fromDate, Validators.required],
      validityTo: [toDate, Validators.required],
      pricelistProducts: this.fb.array([]),
    });

    // ATTACH THE LISTENER TO THIS NEW PERIOD
    this.setupPeriodDateListener(periodGroup);

    this.periodsArray.push(periodGroup);
  }

  private setupPeriodDateListener(periodGroup: FormGroup) {
    periodGroup
      .get('validityFrom')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((fromDateRaw) => {
        if (!fromDateRaw) return;

        // Safely parse the incoming date
        const fromDate =
          fromDateRaw instanceof Date
            ? fromDateRaw
            : fromDateRaw?.toDate
              ? fromDateRaw.toDate()
              : new Date(fromDateRaw);

        // Calculate 1 year minus 1 day
        const newToDate = new Date(fromDate);
        newToDate.setFullYear(newToDate.getFullYear() + 1);
        newToDate.setDate(newToDate.getDate() - 1);

        // Patch the value without emitting a new event to prevent infinite loops
        periodGroup.patchValue({ validityTo: newToDate }, { emitEvent: false });
      });
  }

  // --- CALENDAR DATE RESTRICTIONS ---

  // Ensures "Valid From" cannot be set before the end of the previous period
  getMinFromDate(index: number): Date | null {
    if (index === 0) return null; // No restriction on the first period

    const prevToRaw = this.periodsArray.at(index - 1).get('validityTo')?.value;
    if (prevToRaw) {
      const prevTo =
        prevToRaw instanceof Date
          ? prevToRaw
          : prevToRaw?.toDate
            ? prevToRaw.toDate()
            : new Date(prevToRaw);

      const minDate = new Date(prevTo);
      minDate.setDate(minDate.getDate() + 1);
      return minDate;
    }
    return null;
  }

  // Ensures "Valid To" cannot be set before "Valid From" of the current period
  getMinToDate(index: number): Date | null {
    const currentFromRaw = this.periodsArray.at(index).get('validityFrom')?.value;
    if (currentFromRaw) {
      const currentFrom =
        currentFromRaw instanceof Date
          ? currentFromRaw
          : currentFromRaw?.toDate
            ? currentFromRaw.toDate()
            : new Date(currentFromRaw);
      return new Date(currentFrom);
    }
    return null;
  }

  removePeriod(periodIndex: number) {
    this.periodsArray.removeAt(periodIndex);
  }

  // --- DIALOG INTEGRATION ---
  openProductsDialog(periodIndex: number) {
    const currentProducts = this.getProductsArray(periodIndex).value;
    const currencyName = this.pricelistForm.get('currencyName')?.value;

    const allPeriods = this.periodsArray.value;
    const availablePeriodsToCopy = allPeriods
      .map((p: any, idx: number) => {
        // Format dates safely handling both JS Date and Firebase Timestamp
        const fromDate =
          p.validityFrom instanceof Date
            ? p.validityFrom
            : p.validityFrom?.toDate
              ? p.validityFrom.toDate()
              : new Date(p.validityFrom);
        const toDate =
          p.validityTo instanceof Date
            ? p.validityTo
            : p.validityTo?.toDate
              ? p.validityTo.toDate()
              : new Date(p.validityTo);

        const fromStr = fromDate?.toLocaleDateString() || 'N/A';
        const toStr = toDate?.toLocaleDateString() || 'N/A';

        return {
          label: `Period ${idx + 1} (${fromStr} - ${toStr})`,
          products: p.pricelistProducts || [],
          index: idx,
        };
      })
      // Filter out the current period being edited AND periods with no products
      .filter((p: any) => p.index !== periodIndex && p.products.length > 0);
    // --------------------------------------------------

    const dialogRef = this.dialog.open(PricelistProductsDialogComponent, {
      width: '90vw', // Wide dialog for the table
      maxWidth: '1200px',
      disableClose: true, // Prevent accidental closes
      data: {
        products: currentProducts,
        currencyName: currencyName,
        baseCurrency: this.companySettings.baseCurrency,
        allProducts: this.allProducts,
        allItems: this.allItems,
        allCurrencies: this.allCurrencies,
        availablePeriodsToCopy: availablePeriodsToCopy,
      },
    });

    dialogRef.afterClosed().subscribe((result: PricelistProduct[]) => {
      if (result) {
        const productsArray = this.getProductsArray(periodIndex);
        productsArray.clear(); // Clear old FormArray

        // Rebuild FormArray with new data
        result.forEach((p) => {
          productsArray.push(
            this.fb.group({
              baseProductId: [p.baseProductId, Validators.required],
              displayName: [p.displayName, Validators.required],
              price: [p.price, Validators.required],
            }),
          );
        });

        this.pricelistForm.markAsDirty();
      }
    });
  }

  patchForm(pricelist: any) {
    this.pricelistForm.patchValue({
      name: pricelist.name,
      currencyName: pricelist.currencyName,
      tourOperatorIds: pricelist.tourOperatorIds || [],
    });

    this.periodsArray.clear();
    const periodsToLoad = pricelist.periods || [];

    periodsToLoad.forEach((period: any) => {
      const periodGroup = this.fb.group({
        validityFrom: [
          period.validityFrom?.toDate
            ? period.validityFrom.toDate()
            : new Date(period.validityFrom),
          Validators.required,
        ],
        validityTo: [
          period.validityTo?.toDate ? period.validityTo.toDate() : new Date(period.validityTo),
          Validators.required,
        ],
        pricelistProducts: this.fb.array([]),
      });

      if (period.pricelistProducts) {
        const productsArray = periodGroup.get('pricelistProducts') as FormArray;
        period.pricelistProducts.forEach((p: any) => {
          productsArray.push(
            this.fb.group({
              baseProductId: [p.baseProductId, Validators.required],
              displayName: [p.displayName, Validators.required],
              price: [p.price, Validators.required],
            }),
          );
        });
      }

      this.setupPeriodDateListener(periodGroup);
      this.periodsArray.push(periodGroup);
    });
  }

  onSubmit() {
    if (this.pricelistForm.invalid) return;
    const pricelistData: any = { ...this.pricelistForm.value };
    if (this.isEditMode && this.pricelistId) {
      this.pricelistService
        .update(this.pricelistId, pricelistData)
        .then(() => this.router.navigate(['/pricelists']));
    } else {
      this.pricelistService.add(pricelistData).then(() => this.router.navigate(['/pricelists']));
    }
  }

  getSelectedTourOperators(): any[] {
    const selectedIds = this.pricelistForm.get('tourOperatorIds')?.value || [];
    return this.allTourOperators.filter((to) => selectedIds.includes(to.id));
  }

  removeLinkedTourOperator(idToRemove: string) {
    const currentIds = this.pricelistForm.get('tourOperatorIds')?.value || [];
    this.pricelistForm
      .get('tourOperatorIds')
      ?.setValue(currentIds.filter((id: string) => id !== idToRemove));
  }
}
