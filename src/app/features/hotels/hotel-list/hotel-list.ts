import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

import { Region } from '../../../core/models/location.model';
import { NotificationService } from '../../../core/services/notification.service';
import { ListPageComponent } from '../../../shared/components/list-page/list-page';
import {
  DataTableComponent,
  DropdownFilter,
} from '../../../shared/components/data-table/data-table';
import { ColumnDefinition } from '../../../shared/components/data-table/column-definition.model';
import { Partner, PartnerType } from '../../partners/models/partner.model';
import { PartnerService } from '../../partners/services/partner.service';

@Component({
  selector: 'app-hotel-list',
  standalone: true,
  imports: [CommonModule, ListPageComponent, DataTableComponent],
  templateUrl: './hotel-list.html',
})
export class HotelListComponent {
  private partnerService = inject(PartnerService);
  private notificationService = inject(NotificationService);

  // Hotels are partners of type HOTEL
  hotels$: Observable<Partner[]> = this.partnerService
    .getAll()
    .pipe(map((partners) => partners.filter((p) => p.type === PartnerType.HOTEL)));

  availableCountries$: Observable<string[]> = this.hotels$.pipe(
    map((hotels) =>
      [...new Set(hotels.map((h) => h.contactInfo?.country).filter((c): c is string => !!c))].sort(
        (a, b) => a.localeCompare(b),
      ),
    ),
  );

  columnsForTable = [
    'name',
    'hotelInfo.starRating',
    'hotelInfo.region',
    'hotelInfo.zone',
    'contactInfo.country',
    'golf',
    'isActive',
  ];

  columnDefs: ColumnDefinition<Partner>[] = [
    { columnDef: 'name', header: 'Name', cell: (h) => h.name, isSortable: true },
    {
      columnDef: 'hotelInfo.starRating',
      header: 'Stars',
      cell: (h) => (h.hotelInfo?.starRating ? String(h.hotelInfo.starRating) : ''),
      isSortable: true,
    },
    {
      columnDef: 'hotelInfo.region',
      header: 'Region',
      cell: (h) => h.hotelInfo?.region ?? '',
      isSortable: true,
    },
    {
      columnDef: 'hotelInfo.zone',
      header: 'Zone',
      cell: (h) => h.hotelInfo?.zone ?? '',
      isSortable: true,
    },
    {
      columnDef: 'contactInfo.country',
      header: 'Country',
      cell: (h) => h.contactInfo?.country ?? '',
      isSortable: true,
    },
    {
      columnDef: 'golf',
      header: 'Golf',
      cell: (h) => (h.hotelDetails?.isGolfHotel ? 'Golf' : ''),
      isSortable: true,
    },
    {
      columnDef: 'isActive',
      header: 'Active',
      cell: (h) => (h.isActive === false ? 'No' : 'Yes'),
      isSortable: true,
    },
  ];

  dropdownFilters: DropdownFilter<Partner>[] = [
    {
      columnDef: 'hotelInfo.region',
      placeholder: 'Filter by Region',
      options: Object.values(Region),
      multiple: true,
      searchable: false,
    },
    {
      columnDef: 'contactInfo.country',
      placeholder: 'Filter by Country',
      options: this.availableCountries$,
      multiple: true,
      searchable: true,
    },
  ];

  hotelEditRoute = (hotel: Partner) => ['/hotels', 'edit', hotel.id];

  async onDeleteHotel(hotel: Partner) {
    if (confirm(`Are you sure you want to delete hotel "${hotel.name}"?`)) {
      try {
        await this.partnerService.delete(hotel.id);
        this.notificationService.showSuccess('Hotel deleted successfully.');
      } catch (error) {
        console.error('Error deleting hotel:', error);
        this.notificationService.showError('Failed to delete hotel.');
      }
    }
  }
}
