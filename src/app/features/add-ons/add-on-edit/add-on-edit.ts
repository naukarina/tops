import { Component, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { firstValueFrom, map, Observable } from 'rxjs';

import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { EditPageComponent } from '../../../shared/components/edit-page/edit-page';
import { NotificationService } from '../../../core/services/notification.service';
import { CompanySettingsService } from '../../../core/services/company-settings.service';
import { Partner, PartnerType } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import { Product } from '../../products/models/product.model';
import { ProductService } from '../../products/services/product.service';
import { SearchableSelectComponent } from '../../../shared/components/searchable-select/searchable-select';
import {
  DISPATCH_TYPES,
  RESERVATION_TYPE_LABELS,
  ReservationType,
} from '../../reservations/models/reservation.model';
import { ADD_ON_QTY_RULE_LABELS, AddOn, AddOnQtyRule } from '../models/add-on.model';
import { AddOnService } from '../services/add-on.service';
import { normalizeAddOnCode } from '../utils/add-on.util';

/** Selected in the supplier list: no fixed supplier, the one carrying out the service. */
const SERVICE_SUPPLIER = '';

@Component({
  selector: 'app-add-on-edit',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    RouterModule,
    EditPageComponent,
    SearchableSelectComponent,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatButtonModule,
    MatSlideToggleModule,
  ],
  templateUrl: './add-on-edit.html',
  styleUrls: ['./add-on-edit.scss'],
})
export class AddOnEditComponent implements OnInit {
  private fb = inject(FormBuilder);
  private addOnService = inject(AddOnService);
  private partnerService = inject(PartnerService);
  private productService = inject(ProductService);
  private notificationService = inject(NotificationService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  readonly baseCurrency = inject(CompanySettingsService).baseCurrency;
  readonly SERVICE_SUPPLIER = SERVICE_SUPPLIER;
  readonly qtyRules = Object.values(AddOnQtyRule).map((value) => ({
    value,
    label: ADD_ON_QTY_RULE_LABELS[value],
  }));
  readonly reservationTypes = DISPATCH_TYPES.map((value) => ({
    value,
    label: RESERVATION_TYPE_LABELS[value],
  }));

  form!: FormGroup;
  addOnId: string | null = null;
  isEditMode = false;

  suppliers$: Observable<Partner[]> = this.partnerService
    .getAll()
    .pipe(
      map((partners) =>
        partners
          .filter((p) => p.type === PartnerType.SUPPLIER)
          .sort((a, b) => a.name.localeCompare(b.name)),
      ),
    );

  products$: Observable<Product[]> = this.productService
    .getAll()
    .pipe(map((products) => [...products].sort((a, b) => a.name.localeCompare(b.name))));

  ngOnInit(): void {
    this.addOnId = this.route.snapshot.paramMap.get('id');
    this.isEditMode = !!this.addOnId;

    this.form = this.fb.group({
      name: ['', Validators.required],
      code: ['', Validators.required],
      partnerId: [SERVICE_SUPPLIER],
      unitCost: [0, [Validators.required, Validators.min(0)]],
      qtyRule: [AddOnQtyRule.PER_BOOKING, Validators.required],
      reservationTypes: [[ReservationType.ARRIVAL] as ReservationType[], Validators.required],
      defaultOn: [false],
      active: [true],
      order: [0],
      remarks: [null as string | null],
      sellingPrice: [0, [Validators.min(0)]],
      chargeByDefault: [false],
      billingProductId: [null as string | null],
    });

    // Suggest a code from the name while the code has not been typed.
    this.form.get('name')!.valueChanges.subscribe((name: string) => {
      const code = this.form.get('code')!;
      if (!this.isEditMode && !code.dirty) code.setValue(normalizeAddOnCode(name));
    });

    if (this.addOnId) this.load(this.addOnId);
    else this.suggestOrder();
  }

  private async load(id: string) {
    const addOn = await firstValueFrom(this.addOnService.get(id));
    if (!addOn) return;
    this.form.patchValue({
      name: addOn.name,
      code: addOn.code,
      partnerId: addOn.partnerId ?? SERVICE_SUPPLIER,
      unitCost: addOn.unitCost ?? 0,
      qtyRule: addOn.qtyRule ?? AddOnQtyRule.PER_BOOKING,
      reservationTypes: addOn.reservationTypes ?? [],
      defaultOn: !!addOn.defaultOn,
      active: addOn.active !== false,
      order: addOn.order ?? 0,
      remarks: addOn.remarks ?? null,
      sellingPrice: addOn.sellingPrice ?? 0,
      chargeByDefault: !!addOn.chargeByDefault,
      billingProductId: addOn.billingProductId ?? null,
    });
  }

  private async suggestOrder() {
    const all = await firstValueFrom(this.addOnService.getAll());
    this.form.get('order')!.setValue(Math.max(0, ...all.map((a) => a.order || 0)) + 1);
  }

  async onSubmit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.notificationService.showError('Please check the form for errors.');
      return;
    }
    const v = this.form.getRawValue();
    const code = normalizeAddOnCode(v.code);

    const all = await firstValueFrom(this.addOnService.getAll());
    if (all.some((a) => a.code === code && a.id !== this.addOnId)) {
      this.notificationService.showError(`Another add-on already has the code ${code}.`);
      return;
    }

    const suppliers = await firstValueFrom(this.suppliers$);
    const supplier = suppliers.find((p) => p.id === v.partnerId) ?? null;
    const products = await firstValueFrom(this.products$);
    const billingProduct = products.find((p) => p.id === v.billingProductId) ?? null;

    const data: Partial<AddOn> = {
      name: v.name.trim(),
      code,
      partnerId: supplier?.id ?? null,
      partnerName: supplier?.name ?? null,
      unitCost: Number(v.unitCost) || 0,
      qtyRule: v.qtyRule,
      reservationTypes: v.reservationTypes ?? [],
      defaultOn: !!v.defaultOn,
      active: !!v.active,
      order: Number(v.order) || 0,
      remarks: v.remarks?.trim() || null,
      sellingPrice: Number(v.sellingPrice) || 0,
      chargeByDefault: !!v.chargeByDefault,
      billingProductId: billingProduct?.id ?? null,
      billingProductName: billingProduct?.name ?? null,
    };

    try {
      if (this.addOnId) {
        await this.addOnService.update(this.addOnId, data);
        this.notificationService.showSuccess('Add-on updated.');
      } else {
        await this.addOnService.add(data as AddOn);
        this.notificationService.showSuccess('Add-on created.');
      }
      this.router.navigate(['/add-ons']);
    } catch (error: any) {
      console.error(error);
      this.notificationService.showError(error?.message || 'Error saving the add-on.');
    }
  }
}
