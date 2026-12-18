import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';

import { CurrencyName } from '../../../core/models/currency.model';
import { Region, countryList } from '../../../core/models/location.model';
import { AuthService } from '../../../core/auth/auth.service';
import { UserProfileService } from '../../../core/auth/user-profile.service';
import { NotificationService } from '../../../core/services/notification.service';
import { EditPageComponent } from '../../../shared/components/edit-page/edit-page';
import { RichTextEditorComponent } from '../../../shared/components/rich-text-editor/rich-text-editor';
import { SearchableSelectComponent } from '../../../shared/components/searchable-select/searchable-select';
import { HotelGolfPdf, Partner, PartnerType } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import { HotelFileService, MAX_GOLF_PDF_BYTES } from '../services/hotel-file.service';

@Component({
  selector: 'app-hotel-edit',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatButtonModule,
    MatIconModule,
    MatSelectModule,
    MatSlideToggleModule,
    EditPageComponent,
    RichTextEditorComponent,
    SearchableSelectComponent,
  ],
  templateUrl: './hotel-edit.html',
  styleUrl: './hotel-edit.scss',
})
export class HotelEditComponent implements OnInit {
  private fb = inject(FormBuilder);
  private partnerService = inject(PartnerService);
  private fileService = inject(HotelFileService);
  private notification = inject(NotificationService);
  private authService = inject(AuthService);
  private userProfileService = inject(UserProfileService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  isEditMode = false;
  saving = false;
  currencies = Object.values(CurrencyName);
  countries = countryList;
  regions = Object.values(Region);
  starRatings = [1, 2, 3, 4, 5];
  subDmcs$ = this.userProfileService.userSubDmcs$;

  private hotelId: string | null = null;
  private companyId = '';

  // Golf PDF: the stored file, and what the user changed since loading
  storedPdf: HotelGolfPdf | null = null;
  pendingPdf: File | null = null;
  pdfRemoved = false;

  form = this.fb.group({
    isActive: this.fb.control(true, { nonNullable: true }),
    name: this.fb.control('', { nonNullable: true, validators: Validators.required }),
    subDmc: this.fb.control<string | null>(null),
    hotelInfo: this.fb.group({
      starRating: this.fb.control<number | null>(null),
      region: this.fb.control<Region | null>(null),
      zone: this.fb.control<string | null>(null),
    }),
    contactInfo: this.fb.group({
      email: this.fb.control('', { nonNullable: true, validators: [Validators.email] }),
      tel: this.fb.control(''),
      tel2: this.fb.control(''),
      address: this.fb.control(''),
      zip: this.fb.control(''),
      town: this.fb.control(''),
      country: this.fb.control<string | null>(null),
    }),
    taxinfo: this.fb.group({
      brn: this.fb.control(''),
      isVatRegistered: this.fb.control(false, { nonNullable: true }),
      vatNumber: this.fb.control(''),
    }),
    currencyName: this.fb.control<CurrencyName | null>(null, Validators.required),
    contractCountries: this.fb.control<string[] | null>(null),
    remarks: this.fb.control(''),
    apiCode: this.fb.control<string | null>(null),
    hotelDetails: this.fb.group({
      description: this.fb.control('', { nonNullable: true }),
      cancellationPolicy: this.fb.control('', { nonNullable: true }),
      checkInOutPolicy: this.fb.control('', { nonNullable: true }),
      isGolfHotel: this.fb.control(false, { nonNullable: true }),
      golfIncluded: this.fb.array<FormControl<string>>([]),
      golfExcluded: this.fb.array<FormControl<string>>([]),
    }),
  });

  get isGolfHotel(): boolean {
    return this.form.controls.hotelDetails.controls.isGolfHotel.value;
  }

  get golfIncluded() {
    return this.form.controls.hotelDetails.controls.golfIncluded;
  }

  get golfExcluded() {
    return this.form.controls.hotelDetails.controls.golfExcluded;
  }

  async ngOnInit(): Promise<void> {
    this.hotelId = this.route.snapshot.paramMap.get('id');
    this.isEditMode = !!this.hotelId;
    this.companyId = this.authService.currentUserProfile?.companyId ?? '';

    if (!this.hotelId) return;
    const hotel = await firstValueFrom(this.partnerService.get(this.hotelId));
    if (!hotel || hotel.type !== PartnerType.HOTEL) {
      this.notification.showError('Hotel not found.');
      this.router.navigate(['/hotels']);
      return;
    }

    this.companyId = hotel.companyId;
    const { hotelDetails, ...rest } = hotel;
    this.form.patchValue(rest as any);
    if (hotelDetails) {
      this.form.controls.hotelDetails.patchValue({
        description: hotelDetails.description ?? '',
        cancellationPolicy: hotelDetails.cancellationPolicy ?? '',
        checkInOutPolicy: hotelDetails.checkInOutPolicy ?? '',
        isGolfHotel: !!hotelDetails.isGolfHotel,
      });
      (hotelDetails.golfIncluded ?? []).forEach((t) => this.addListItem(this.golfIncluded, t));
      (hotelDetails.golfExcluded ?? []).forEach((t) => this.addListItem(this.golfExcluded, t));
      this.storedPdf = hotelDetails.golfPdf ?? null;
    }
  }

  // --- Included / excluded lists ---

  addListItem(list: FormArray<FormControl<string>>, text = '') {
    list.push(new FormControl(text, { nonNullable: true }));
  }

  removeListItem(list: FormArray<FormControl<string>>, index: number) {
    list.removeAt(index);
  }

  private listValues(list: FormArray<FormControl<string>>): string[] {
    return list.value.map((t) => t.trim()).filter(Boolean);
  }

  // --- Golf PDF ---

  get pdfName(): string | null {
    if (this.pendingPdf) return this.pendingPdf.name;
    return this.pdfRemoved ? null : (this.storedPdf?.name ?? null);
  }

  onPdfSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // the same file can be chosen again
    if (!file) return;
    if (file.type !== 'application/pdf') {
      this.notification.showError('Please choose a PDF file.');
    } else if (file.size > MAX_GOLF_PDF_BYTES) {
      this.notification.showError('The PDF is larger than 10 MB.');
    } else {
      this.pendingPdf = file;
    }
  }

  removePdf() {
    this.pendingPdf = null;
    this.pdfRemoved = !!this.storedPdf;
  }

  async openStoredPdf() {
    if (!this.storedPdf) return;
    try {
      window.open(await this.fileService.url(this.storedPdf.path), '_blank', 'noopener');
    } catch (error) {
      console.error('Could not open the PDF:', error);
      this.notification.showError('Could not open the PDF.');
    }
  }

  // --- Save ---

  async onSubmit(): Promise<void> {
    if (this.form.invalid || this.saving) return;
    this.saving = true;

    // A new hotel gets its id first, so its files can be stored under it
    const newRef = this.hotelId ? null : this.partnerService.newRef();
    const hotelId = this.hotelId ?? newRef!.id;

    let golfPdf = this.storedPdf;
    let obsoletePath: string | null = null; // deleted once the hotel is saved
    let uploadedPath: string | null = null; // deleted again if saving fails

    try {
      if (this.pdfRemoved && golfPdf) {
        obsoletePath = golfPdf.path;
        golfPdf = null;
      }
      if (this.pendingPdf) {
        uploadedPath = `hotels/${this.companyId}/${hotelId}/golf-${Date.now()}.pdf`;
        await this.fileService.upload(uploadedPath, this.pendingPdf);
        if (golfPdf) obsoletePath = golfPdf.path;
        golfPdf = {
          path: uploadedPath,
          name: this.pendingPdf.name,
          size: this.pendingPdf.size,
          uploadedAt: new Date(),
        };
      }

      const { hotelDetails, ...raw } = this.form.getRawValue();
      const hotel = {
        ...raw,
        type: PartnerType.HOTEL,
        hotelDetails: {
          description: hotelDetails.description,
          cancellationPolicy: hotelDetails.cancellationPolicy,
          checkInOutPolicy: hotelDetails.checkInOutPolicy,
          isGolfHotel: hotelDetails.isGolfHotel,
          golfIncluded: this.listValues(this.golfIncluded),
          golfExcluded: this.listValues(this.golfExcluded),
          golfPdf,
        },
      } as unknown as Partner;

      if (newRef) {
        await this.partnerService.commitBatch([this.partnerService.createOp(hotel, newRef)]);
      } else {
        await this.partnerService.update(hotelId, hotel);
      }
    } catch (error) {
      console.error('Error saving hotel:', error);
      this.saving = false;
      if (uploadedPath) this.fileService.remove(uploadedPath).catch(() => {});
      this.notification.showError('Could not save the hotel.');
      return;
    }

    if (obsoletePath) this.fileService.remove(obsoletePath).catch(() => {});
    this.notification.showSuccess('Hotel saved.');
    this.router.navigate(['/hotels']);
  }
}
