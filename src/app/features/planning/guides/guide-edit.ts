import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { EditPageComponent } from '../../../shared/components/edit-page/edit-page';
import { NotificationService } from '../../../core/services/notification.service';
import { Guide } from '../models/planning.model';
import { GuideService } from '../services/planning.services';

@Component({
  selector: 'app-guide-edit',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    RouterModule,
    EditPageComponent,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSlideToggleModule,
  ],
  template: `
    <app-edit-page [title]="isEditMode ? 'Edit Guide' : 'New Guide'">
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
          <mat-form-field appearance="outline" class="w-100">
            <mat-label>Languages</mat-label>
            <input matInput formControlName="languages" placeholder="EN, FR, DE" />
            <mat-hint>Separated by commas</mat-hint>
          </mat-form-field>
          <mat-form-field appearance="outline" class="w-100">
            <mat-label>Remarks</mat-label>
            <textarea matInput formControlName="remarks"></textarea>
          </mat-form-field>
          <mat-slide-toggle formControlName="isActive">Active (offered when planning)</mat-slide-toggle>
        </form>
      </div>
      <div form-actions>
        <button mat-stroked-button type="button" routerLink="/guides" class="me-2">Back</button>
        <button mat-flat-button color="primary" type="button" (click)="onSubmit()" [disabled]="form.invalid">Save</button>
      </div>
    </app-edit-page>
  `,
})
export class GuideEditComponent implements OnInit {
  private fb = inject(FormBuilder);
  private service = inject(GuideService);
  private notificationService = inject(NotificationService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  form!: FormGroup;
  isEditMode = false;
  id: string | null = null;

  async ngOnInit(): Promise<void> {
    this.id = this.route.snapshot.paramMap.get('id');
    this.isEditMode = !!this.id;
    this.form = this.fb.group({
      name: ['', Validators.required],
      phone: [null as string | null],
      languages: [''],
      remarks: [null as string | null],
      isActive: [true],
    });
    if (this.id) {
      const g = await firstValueFrom(this.service.get(this.id));
      if (g) this.form.patchValue({ ...g, languages: (g.languages ?? []).join(', ') });
    }
  }

  async onSubmit(): Promise<void> {
    if (this.form.invalid) return;
    const v = this.form.value;
    const data: Partial<Guide> = {
      name: v.name.trim(),
      phone: v.phone?.trim() || null,
      languages: String(v.languages ?? '')
        .split(',')
        .map((s: string) => s.trim().toUpperCase())
        .filter(Boolean),
      remarks: v.remarks || null,
      isActive: !!v.isActive,
    };
    try {
      if (this.id) await this.service.update(this.id, data);
      else await this.service.add(data as Guide);
      this.notificationService.showSuccess('Guide saved.');
      this.router.navigate(['/guides']);
    } catch (error: any) {
      this.notificationService.showError(error?.message || 'Failed to save the guide.');
    }
  }
}
