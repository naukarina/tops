import { Component, OnDestroy, OnInit, inject } from '@angular/core';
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
import { HotelFile, Partner, PartnerType } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';
import {
  HotelFileService,
  MAX_FILE_BYTES,
  MAX_PHOTOS,
  PHOTO_TYPES,
} from '../services/hotel-file.service';

// A single stored file (a PDF) and what the user changed since loading
interface FileSlot {
  stored: HotelFile | null;
  pending: File | null;
  removed: boolean;
}

// One photo in display order: already stored, or newly chosen
interface PhotoItem {
  stored: HotelFile | null;
  file: File | null;
  preview: string;
}

const emptySlot = (): FileSlot => ({ stored: null, pending: null, removed: false });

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
export class HotelEditComponent implements OnInit, OnDestroy {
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

  // Files: stored ones, and what the user changed since loading (saved with the hotel)
  golfPdf = emptySlot();
  factsheet = emptySlot();
  photos: PhotoItem[] = [];
  private removedPhotos: HotelFile[] = [];
  readonly maxPhotos = MAX_PHOTOS;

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
      this.golfPdf.stored = hotelDetails.golfPdf ?? null;
      this.factsheet.stored = hotelDetails.factsheetPdf ?? null;
      this.photos = (hotelDetails.photos ?? []).map((stored) => ({
        stored,
        file: null,
        preview: stored.url ?? '',
      }));
      this.photos
        .filter((p) => !p.preview)
        .forEach((p) =>
          this.fileService
            .url(p.stored!.path)
            .then((url) => (p.preview = url))
            .catch(() => {}),
        );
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

  ngOnDestroy() {
    this.photos.forEach((p) => p.file && URL.revokeObjectURL(p.preview));
  }

  // --- PDFs (golf programme, fact sheet) ---

  slotName(slot: FileSlot): string | null {
    if (slot.pending) return slot.pending.name;
    return slot.removed ? null : (slot.stored?.name ?? null);
  }

  onPdfSelected(slot: FileSlot, event: Event) {
    const file = this.chosenFiles(event)[0];
    if (!file) return;
    if (file.type !== 'application/pdf') {
      this.notification.showError('Please choose a PDF file.');
    } else if (file.size > MAX_FILE_BYTES) {
      this.notification.showError('The PDF is larger than 10 MB.');
    } else {
      slot.pending = file;
    }
  }

  removePdf(slot: FileSlot) {
    slot.pending = null;
    slot.removed = !!slot.stored;
  }

  async openStoredPdf(slot: FileSlot) {
    if (!slot.stored) return;
    try {
      window.open(await this.fileService.url(slot.stored.path), '_blank', 'noopener');
    } catch (error) {
      console.error('Could not open the PDF:', error);
      this.notification.showError('Could not open the PDF.');
    }
  }

  // --- Photos ---

  onPhotosSelected(event: Event) {
    for (const file of this.chosenFiles(event)) {
      if (!PHOTO_TYPES[file.type]) {
        this.notification.showError(`${file.name}: only JPEG, PNG or WebP photos.`);
      } else if (file.size > MAX_FILE_BYTES) {
        this.notification.showError(`${file.name} is larger than 10 MB.`);
      } else if (this.photos.length >= MAX_PHOTOS) {
        this.notification.showError(`A hotel can have up to ${MAX_PHOTOS} photos.`);
        break;
      } else {
        this.photos.push({ stored: null, file, preview: URL.createObjectURL(file) });
      }
    }
  }

  movePhoto(index: number, by: -1 | 1) {
    const target = index + by;
    if (target < 0 || target >= this.photos.length) return;
    [this.photos[index], this.photos[target]] = [this.photos[target], this.photos[index]];
  }

  removePhoto(index: number) {
    const [photo] = this.photos.splice(index, 1);
    if (photo.file) URL.revokeObjectURL(photo.preview);
    else if (photo.stored) this.removedPhotos.push(photo.stored);
  }

  /** The files chosen in a file input; the input is reset so the same file can be chosen again. */
  private chosenFiles(event: Event): File[] {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    return files;
  }

  // --- Save ---

  async onSubmit(): Promise<void> {
    if (this.form.invalid || this.saving) return;
    this.saving = true;

    // A new hotel gets its id first, so its files can be stored under it
    const newRef = this.hotelId ? null : this.partnerService.newRef();
    const hotelId = this.hotelId ?? newRef!.id;
    const folder = `hotels/${this.companyId}/${hotelId}`;

    const obsolete: string[] = []; // deleted once the hotel is saved
    const uploaded: string[] = []; // deleted again if saving fails

    const upload = async (file: File, name: string): Promise<HotelFile> => {
      const path = `${folder}/${name}`;
      const url = await this.fileService.upload(path, file);
      uploaded.push(path);
      return { path, name: file.name, size: file.size, uploadedAt: new Date(), url };
    };

    const resolvePdf = async (slot: FileSlot, name: string): Promise<HotelFile | null> => {
      let file = slot.stored;
      if (slot.removed && file) {
        obsolete.push(file.path);
        file = null;
      }
      if (slot.pending) {
        if (file) obsolete.push(file.path);
        file = await upload(slot.pending, `${name}-${Date.now()}.pdf`);
      }
      return file;
    };

    try {
      const golfPdf = await resolvePdf(this.golfPdf, 'golf');
      const factsheetPdf = await resolvePdf(this.factsheet, 'factsheet');
      const photos = await Promise.all(
        this.photos.map(
          (p, i) =>
            p.stored ?? upload(p.file!, `photo-${Date.now()}-${i}.${PHOTO_TYPES[p.file!.type]}`),
        ),
      );
      this.removedPhotos.forEach((p) => obsolete.push(p.path));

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
          factsheetPdf,
          photos,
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
      uploaded.forEach((path) => this.fileService.remove(path).catch(() => {}));
      this.notification.showError('Could not save the hotel.');
      return;
    }

    obsolete.forEach((path) => this.fileService.remove(path).catch(() => {}));
    this.notification.showSuccess('Hotel saved.');
    this.router.navigate(['/hotels']);
  }
}
