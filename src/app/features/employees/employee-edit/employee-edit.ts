import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { EditPageComponent } from '../../../shared/components/edit-page/edit-page';
import { NotificationService } from '../../../core/services/notification.service';
import { Region } from '../../../core/models/location.model';
import { UserService } from '../../users/services/user.service';
import { Employee, EmployeeAddress } from '../models/employee.model';
import { EmployeeService } from '../services/employee.service';

@Component({
  selector: 'app-employee-edit',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    RouterModule,
    EditPageComponent,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatRadioModule,
    MatSelectModule,
    MatSlideToggleModule,
  ],
  template: `
    <app-edit-page [title]="isEditMode ? 'Edit Employee' : 'New Employee'">
      <div form-fields>
        <form [formGroup]="form" (ngSubmit)="onSubmit()">
          <div class="form-row">
            <mat-form-field appearance="outline">
              <mat-label>Name</mat-label>
              <input matInput formControlName="name" required />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Job title</mat-label>
              <input matInput formControlName="jobTitle" placeholder="e.g. Reservations" />
            </mat-form-field>
          </div>
          <div class="form-row">
            <mat-form-field appearance="outline">
              <mat-label>Phone</mat-label>
              <input matInput formControlName="phone" />
            </mat-form-field>
            <mat-form-field appearance="outline">
              <mat-label>Email</mat-label>
              <input matInput formControlName="email" type="email" />
            </mat-form-field>
          </div>
          <mat-form-field appearance="outline" class="w-100">
            <mat-label>TIZAN account</mat-label>
            <mat-select formControlName="userId">
              <mat-option [value]="null">No account</mat-option>
              @for (u of users$ | async; track u.id) {
                <mat-option [value]="u.id">{{ u.displayName }} ({{ u.email }})</mat-option>
              }
            </mat-select>
            <mat-hint>Only for employees who log in to TIZAN</mat-hint>
          </mat-form-field>

          <h3 class="section-title">Addresses</h3>
          <p class="section-hint">Offered as pickup and drop-off places when creating a staff transfer.</p>
          <div formArrayName="addresses">
            @for (a of addresses.controls; track a; let i = $index) {
              <div class="address-row" [formGroupName]="i">
                <mat-form-field appearance="outline" class="label-field">
                  <mat-label>Label</mat-label>
                  <input matInput formControlName="label" placeholder="Home" />
                </mat-form-field>
                <mat-form-field appearance="outline" class="address-field">
                  <mat-label>Address</mat-label>
                  <input matInput formControlName="address" required />
                </mat-form-field>
                <mat-form-field appearance="outline" class="region-field">
                  <mat-label>Region</mat-label>
                  <mat-select formControlName="region">
                    <mat-option [value]="null">—</mat-option>
                    @for (r of regions; track r) {
                      <mat-option [value]="r">{{ regionLabel(r) }}</mat-option>
                    }
                  </mat-select>
                </mat-form-field>
                <mat-radio-button [checked]="a.value.isDefault" (change)="setDefault(i)" aria-label="Default address">
                  Default
                </mat-radio-button>
                <button mat-icon-button type="button" (click)="removeAddress(i)" aria-label="Remove address">
                  <mat-icon>delete</mat-icon>
                </button>
              </div>
            }
          </div>
          <button mat-stroked-button type="button" (click)="addAddress()" class="mb-3">
            <mat-icon>add</mat-icon> Add address
          </button>

          <mat-form-field appearance="outline" class="w-100">
            <mat-label>Remarks</mat-label>
            <textarea matInput formControlName="remarks"></textarea>
          </mat-form-field>
          <mat-slide-toggle formControlName="isActive">Active (offered for new staff transfers)</mat-slide-toggle>
        </form>
      </div>
      <div form-actions>
        <button mat-stroked-button type="button" routerLink="/employees" class="me-2">Back</button>
        <button mat-flat-button color="primary" type="button" (click)="onSubmit()" [disabled]="form.invalid">Save</button>
      </div>
    </app-edit-page>
  `,
  styles: [
    `
      .section-title { font-size: 16px; font-weight: 500; margin: 16px 0 0; }
      .section-hint { font-size: 13px; color: #6c757d; margin: 0 0 12px; }
      .address-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px; }
      .label-field { width: 140px; }
      .address-field { flex: 1 1 280px; }
      .region-field { width: 160px; }
    `,
  ],
})
export class EmployeeEditComponent implements OnInit {
  private fb = inject(FormBuilder);
  private service = inject(EmployeeService);
  private userService = inject(UserService);
  private notificationService = inject(NotificationService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  readonly regions = Object.values(Region);
  readonly users$ = this.userService.getAll();

  form!: FormGroup;
  isEditMode = false;
  id: string | null = null;

  get addresses(): FormArray {
    return this.form.get('addresses') as FormArray;
  }

  regionLabel(r: Region): string {
    return r.replace('_', '-').toLowerCase().replace(/(^|-)\w/g, (s) => s.toUpperCase());
  }

  async ngOnInit(): Promise<void> {
    this.id = this.route.snapshot.paramMap.get('id');
    this.isEditMode = !!this.id;
    this.form = this.fb.group({
      name: ['', Validators.required],
      jobTitle: [null as string | null],
      phone: [null as string | null],
      email: [null as string | null, Validators.email],
      userId: [null as string | null],
      addresses: this.fb.array([]),
      remarks: [null as string | null],
      isActive: [true],
    });
    if (this.id) {
      const e = await firstValueFrom(this.service.get(this.id));
      if (e) {
        (e.addresses ?? []).forEach((a) => this.addresses.push(this.addressGroup(a)));
        const { addresses, ...rest } = e;
        this.form.patchValue(rest);
      }
    }
  }

  private addressGroup(a?: Partial<EmployeeAddress>): FormGroup {
    return this.fb.group({
      label: [a?.label ?? ''],
      address: [a?.address ?? '', Validators.required],
      region: [a?.region ?? null],
      isDefault: [!!a?.isDefault],
    });
  }

  addAddress(): void {
    this.addresses.push(
      this.addressGroup({ label: this.addresses.length ? '' : 'Home', isDefault: this.addresses.length === 0 }),
    );
  }

  removeAddress(i: number): void {
    const wasDefault = this.addresses.at(i).value.isDefault;
    this.addresses.removeAt(i);
    if (wasDefault && this.addresses.length) this.setDefault(0);
  }

  setDefault(i: number): void {
    this.addresses.controls.forEach((c, j) => c.patchValue({ isDefault: j === i }));
  }

  async onSubmit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.value;
    const addresses: EmployeeAddress[] = (v.addresses as EmployeeAddress[])
      .map((a) => ({
        label: (a.label ?? '').trim(),
        address: (a.address ?? '').trim(),
        region: a.region ?? null,
        isDefault: !!a.isDefault,
      }))
      .filter((a) => a.address);
    if (addresses.length && !addresses.some((a) => a.isDefault)) addresses[0].isDefault = true;

    const data: Partial<Employee> = {
      name: v.name.trim(),
      jobTitle: v.jobTitle?.trim() || null,
      phone: v.phone?.trim() || null,
      email: v.email?.trim() || null,
      userId: v.userId || null,
      addresses,
      remarks: v.remarks || null,
      isActive: !!v.isActive,
    };
    try {
      if (this.id) await this.service.update(this.id, data);
      else await this.service.add(data as Employee);
      this.notificationService.showSuccess('Employee saved.');
      this.router.navigate(['/employees']);
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'Failed to save the employee.');
    }
  }
}
