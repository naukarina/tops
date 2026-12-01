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
import { Driver, Vehicle } from '../models/planning.model';
import { DriverService, VehicleService } from '../services/planning.services';

@Component({
  selector: 'app-driver-edit',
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
    <app-edit-page [title]="isEditMode ? 'Edit Driver' : 'New Driver'">
      <div form-fields>
        <form [formGroup]="form" (ngSubmit)="onSubmit()">
          <div class="form-row">
            <mat-form-field appearance="outline">
              <mat-label>Name</mat-label>
              <input matInput formControlName="name" required />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Phone</mat-label>
              <input matInput formControlName="phone" />
            </mat-form-field>
          </div>
          <div class="form-row">
            <mat-form-field appearance="outline">
              <mat-label>Licence number</mat-label>
              <input matInput formControlName="licenseNumber" />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Usual vehicle</mat-label>
              <mat-select formControlName="defaultVehicleId">
                <mat-option [value]="null">None</mat-option>
                @for (v of vehicles; track v.id) {
                  <mat-option [value]="v.id">{{ v.name }}</mat-option>
                }
              </mat-select>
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
        <button mat-stroked-button type="button" routerLink="/drivers" class="me-2">Back</button>
        <button mat-flat-button color="primary" type="button" (click)="onSubmit()" [disabled]="form.invalid">Save</button>
      </div>
    </app-edit-page>
  `,
})
export class DriverEditComponent implements OnInit {
  private fb = inject(FormBuilder);
  private service = inject(DriverService);
  private vehicleService = inject(VehicleService);
  private notificationService = inject(NotificationService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  form!: FormGroup;
  isEditMode = false;
  id: string | null = null;
  vehicles: Vehicle[] = [];

  async ngOnInit(): Promise<void> {
    this.id = this.route.snapshot.paramMap.get('id');
    this.isEditMode = !!this.id;
    this.form = this.fb.group({
      name: ['', Validators.required],
      phone: [null as string | null],
      licenseNumber: [null as string | null],
      defaultVehicleId: [null as string | null],
      remarks: [null as string | null],
      isActive: [true],
    });

    this.vehicles = ((await firstValueFrom(this.vehicleService.getAll())) ?? [])
      .filter((v) => v.isActive !== false)
      .sort((a, b) => a.name.localeCompare(b.name));
    if (this.id) {
      const d = await firstValueFrom(this.service.get(this.id));
      if (d) this.form.patchValue(d);
    }
  }

  async onSubmit(): Promise<void> {
    if (this.form.invalid) return;
    const v = this.form.value;
    const data: Partial<Driver> = {
      name: v.name.trim(),
      phone: v.phone?.trim() || null,
      licenseNumber: v.licenseNumber?.trim() || null,
      defaultVehicleId: v.defaultVehicleId ?? null,
      remarks: v.remarks || null,
      isActive: !!v.isActive,
    };
    try {
      if (this.id) await this.service.update(this.id, data);
      else await this.service.add(data as Driver);
      this.notificationService.showSuccess('Driver saved.');
      this.router.navigate(['/drivers']);
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'Failed to save the driver.');
    }
  }
}
