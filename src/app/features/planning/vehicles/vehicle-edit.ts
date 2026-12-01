import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { EditPageComponent } from '../../../shared/components/edit-page/edit-page';
import { NotificationService } from '../../../core/services/notification.service';
import { VehicleCategory } from '../../vehicle-categories/models/vehicle-category.model';
import { VehicleCategoryService } from '../../vehicle-categories/services/vehicle-category.service';
import { Vehicle } from '../models/planning.model';
import { VehicleService } from '../services/planning.services';

@Component({
  selector: 'app-vehicle-edit',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    RouterModule,
    EditPageComponent,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
  ],
  template: `
    <app-edit-page [title]="isEditMode ? 'Edit Vehicle' : 'New Vehicle'">
      <div form-fields>
        <form [formGroup]="form" (ngSubmit)="onSubmit()">
          <div class="form-row">
            <mat-form-field appearance="outline">
              <mat-label>Name</mat-label>
              <input matInput formControlName="name" placeholder="e.g. Minibus 3" required />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Plate number</mat-label>
              <input matInput formControlName="plateNumber" />
            </mat-form-field>
          </div>
          <div class="form-row">
            <mat-form-field appearance="outline">
              <mat-label>Category</mat-label>
              <mat-select formControlName="vehicleCategoryId" (selectionChange)="onCategory($event.value)">
                <mat-option [value]="null">None</mat-option>
                @for (c of categories; track c.id) {
                  <mat-option [value]="c.id">{{ c.name }} ({{ c.capacity }})</mat-option>
                }
              </mat-select>
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Guest seats</mat-label>
              <input matInput type="number" formControlName="capacity" min="1" required />
            </mat-form-field>
          </div>
          <mat-form-field appearance="outline" class="w-100">
            <mat-label>Remarks</mat-label>
            <textarea matInput formControlName="remarks"></textarea>
          </mat-form-field>
          <mat-slide-toggle formControlName="isActive">Active (offered when planning)</mat-slide-toggle>
        </form>
      </div>
      <div form-actions>
        <button mat-stroked-button type="button" routerLink="/vehicles" class="me-2">Back</button>
        <button mat-flat-button color="primary" type="button" (click)="onSubmit()" [disabled]="form.invalid">Save</button>
      </div>
    </app-edit-page>
  `,
})
export class VehicleEditComponent implements OnInit {
  private fb = inject(FormBuilder);
  private service = inject(VehicleService);
  private categoryService = inject(VehicleCategoryService);
  private notificationService = inject(NotificationService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  form!: FormGroup;
  isEditMode = false;
  id: string | null = null;
  categories: VehicleCategory[] = [];

  async ngOnInit(): Promise<void> {
    this.id = this.route.snapshot.paramMap.get('id');
    this.isEditMode = !!this.id;
    this.form = this.fb.group({
      name: ['', Validators.required],
      plateNumber: [null as string | null],
      vehicleCategoryId: [null as string | null],
      capacity: [null as number | null, [Validators.required, Validators.min(1)]],
      remarks: [null as string | null],
      isActive: [true],
    });

    this.categories = ((await firstValueFrom(this.categoryService.getAll())) ?? []).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    if (this.id) {
      const v = await firstValueFrom(this.service.get(this.id));
      if (v) this.form.patchValue(v);
    }
  }

  /** Picking a category suggests its capacity. */
  onCategory(categoryId: string | null): void {
    const c = this.categories.find((x) => x.id === categoryId);
    if (c && !this.form.value.capacity) this.form.patchValue({ capacity: c.capacity });
  }

  async onSubmit(): Promise<void> {
    if (this.form.invalid) return;
    const value = this.form.value;
    const category = this.categories.find((c) => c.id === value.vehicleCategoryId);
    const data: Partial<Vehicle> = {
      name: value.name.trim(),
      plateNumber: value.plateNumber?.trim() || null,
      vehicleCategoryId: category?.id ?? null,
      vehicleCategoryName: category?.name ?? null,
      capacity: Number(value.capacity),
      remarks: value.remarks || null,
      isActive: !!value.isActive,
    };
    try {
      if (this.id) await this.service.update(this.id, data);
      else await this.service.add(data as Vehicle);
      this.notificationService.showSuccess('Vehicle saved.');
      this.router.navigate(['/vehicles']);
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'Failed to save the vehicle.');
    }
  }
}
