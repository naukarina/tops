// src/app/features/guests/guest-edit/guest-edit.ts
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { Observable, Subject, firstValueFrom, map, takeUntil } from 'rxjs';
import { Guest } from '../models/guest.model';
import { Partner, PartnerType } from '../../../features/partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import { NotificationService } from '../../../core/services/notification.service';

// Material Imports
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatDatepickerModule } from '@angular/material/datepicker'; // Keep for providers

// Shared Components
import { EditPageComponent } from '../../../shared/components/edit-page/edit-page';
import { CommonModule } from '@angular/common';

// --- IMPORT NEW UTILS AND INTERFACE ---
import { GuestForm } from '../guest.form.model';
import { createGuestForm, getGuestFormPatchValue, prepareGuestPayload } from '../guest-form.utils';
import { GuestFormComponent } from '../guest-form/guest-form';
import { GuestService } from '../services/guest.service';

@Component({
  selector: 'app-guest-edit',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    ReactiveFormsModule,
    MatButtonModule,
    MatIconModule,
    EditPageComponent,
    MatDatepickerModule,
    GuestFormComponent, // <-- ADD NEW COMPONENT
  ],
  templateUrl: './guest-edit.html',
  styleUrl: './guest-edit.scss',
})
export class GuestEditComponent implements OnInit, OnDestroy {
  private fb = inject(FormBuilder);
  private guestService = inject(GuestService);
  private partnerService = inject(PartnerService);
  private notificationService = inject(NotificationService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  guestForm!: FormGroup<GuestForm>; // <-- Use shared interface
  isEditMode = false;
  private guestId: string | null = null;
  tourOperators$: Observable<Partner[]>;
  hotels$: Observable<Partner[]>;

  private _onDestroy = new Subject<void>();

  constructor() {
    this.tourOperators$ = this.partnerService
      .getAll()
      .pipe(
        map((partners) =>
          partners
            .filter((p) => p.type === PartnerType.TOUR_OPERATOR)
            .sort((a, b) => a.name.localeCompare(b.name)),
        ),
      );

    this.hotels$ = this.partnerService
      .getAll()
      .pipe(
        map((partners) =>
          partners
            .filter((p) => p.type === PartnerType.HOTEL)
            .sort((a, b) => a.name.localeCompare(b.name)),
        ),
      );
  }

  ngOnInit(): void {
    // --- USE UTILITY TO CREATE FORM ---
    this.guestForm = createGuestForm(this.fb);

    // --- REMOVED valueChanges listeners (moved to GuestFormComponent),
    //     including the tour-operator-name sync. ---

    // Going from one guest to another (header search) keeps this page and only changes the id.
    this.route.paramMap
      .pipe(takeUntil(this._onDestroy))
      .subscribe((params) => this.load(params.get('id')));
  }

  private async load(id: string | null): Promise<void> {
    this.guestId = id;
    this.isEditMode = !!id;
    // Nothing of the previous guest may stay in the form (the empty form also blocks Save).
    this.guestForm.reset();

    if (id) {
      const [guestData, hotels] = await Promise.all([
        firstValueFrom(this.guestService.get(id)),
        firstValueFrom(this.hotels$),
      ]);
      if (this.guestId !== id) return; // another guest was opened meanwhile

      if (guestData) {
        // --- USE UTILITY TO GET PATCH VALUE ---
        const formData = getGuestFormPatchValue(guestData, hotels);
        this.guestForm.patchValue(formData);
      } else {
        this.notificationService.showError('Guest not found!');
        this.router.navigate(['/guests']);
      }
    }
  }

  ngOnDestroy() {
    this._onDestroy.next();
    this._onDestroy.complete();
  }

  async onSubmit(): Promise<void> {
    if (this.guestForm.invalid) {
      this.notificationService.showError('Please fill in all required fields.');
      return;
    }

    const formValue = this.guestForm.getRawValue();

    if (!formValue.tourOperatorId || !formValue.tourOperatorName) {
      this.notificationService.showError('Tour Operator is required.');
      return;
    }

    // --- USE UTILITY TO PREPARE PAYLOAD ---
    const guestPayload = prepareGuestPayload(formValue);

    try {
      if (this.isEditMode && this.guestId) {
        await this.guestService.update(this.guestId, guestPayload as Guest);
        this.notificationService.showSuccess('Guest updated successfully!');
      } else {
        await this.guestService.add(guestPayload as Guest);
        this.notificationService.showSuccess('Guest created successfully!');
      }
      this.router.navigate(['/guests']);
    } catch (error: any) {
      console.error('Error saving guest:', error);
      this.notificationService.showError(error.message || 'Failed to save guest.');
    }
  }
}
