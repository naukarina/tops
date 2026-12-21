import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideNativeDateAdapter } from '@angular/material/core';
import { By } from '@angular/platform-browser';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { Subject, of } from 'rxjs';

import { PermissionService } from '../../../../core/auth/permission.service';
import { NotificationService } from '../../../../core/services/notification.service';
import { PartnerService } from '../../../partners/services/partner.service';
import { SalesOrderSearchResult, SalesOrderService } from '../../services/sales-order.service';
import { SalesOrderSearch } from '../../utils/sales-order-search.util';
import { SalesOrderListComponent } from './sales-order-list';
import { SalesOrderSearchComponent } from './sales-order-search/sales-order-search';

const DAY = 86400000;
const order = (orderNumber: number) => ({ id: `o${orderNumber}`, orderNumber, status: 'DRAFT' });

describe('SalesOrderListComponent', () => {
  let fixture: ComponentFixture<SalesOrderListComponent>;
  let bar: SalesOrderSearchComponent;
  let answer: Subject<SalesOrderSearchResult>;
  const search = jasmine.createSpy('search');
  const showError = jasmine.createSpy('showError');

  const el = () => fixture.nativeElement as HTMLElement;
  const rows = () =>
    [...el().querySelectorAll('td.mat-column-orderNumber')].map((c) => Number(c.textContent));
  const settle = () => {
    tick(300); // typing pause
    fixture.detectChanges();
  };
  const reply = (numbers: number[], capped = false) => {
    answer.next({ orders: numbers.map(order) as any, capped });
    fixture.detectChanges();
  };
  const lastSearch = (): SalesOrderSearch => search.calls.mostRecent().args[0];
  const days = (s: SalesOrderSearch) => Math.round((s.to!.getTime() - s.from!.getTime()) / DAY);

  beforeEach(fakeAsync(() => {
    search.calls.reset();
    search.and.callFake(() => (answer = new Subject()));
    TestBed.configureTestingModule({
      imports: [SalesOrderListComponent, NoopAnimationsModule],
      providers: [
        provideRouter([]),
        provideNativeDateAdapter(),
        { provide: SalesOrderService, useValue: { search } },
        { provide: PartnerService, useValue: { getAll: () => of([]) } },
        { provide: PermissionService, useValue: { hasAccess: () => of(true) } },
        { provide: NotificationService, useValue: { showError } },
      ],
    });
    fixture = TestBed.createComponent(SalesOrderListComponent);
    fixture.detectChanges();
    settle();
    bar = fixture.debugElement.query(By.directive(SalesOrderSearchComponent)).componentInstance;
  }));

  it('opens on the arrivals of the coming month', () => {
    expect(search).toHaveBeenCalledTimes(1);
    expect(lastSearch().type).toBe('arrival');
    expect(days(lastSearch())).toBeLessThanOrEqual(31);
    expect(el().querySelector('mat-progress-bar')).not.toBeNull();
    reply([1, 2]);
    expect(rows()).toEqual([1, 2]);
    expect(el().querySelector('mat-progress-bar')).toBeNull();
  });

  it('follows later changes and drops the answers of an earlier search', fakeAsync(() => {
    const arrivals = answer;
    bar.setType('guestName');
    for (const text of ['n', 'ni', 'nic']) {
      bar.text = text;
      bar.emit();
    }
    settle();
    expect(search).toHaveBeenCalledTimes(2); // one query for all the typing
    expect(lastSearch().text).toBe('nic');
    arrivals.next({ orders: [order(1)] as any, capped: false });
    reply([7], true);
    expect(rows()).toEqual([7]);
    expect(el().textContent).toContain('Too many matches');
    reply([7, 8]);
    expect(rows()).toEqual([7, 8]);
  }));

  it('limits the period: a week for activities, 31 days for the rest', fakeAsync(() => {
    for (const [type, max] of [['activityDate', 6], ['created', 31], ['departure', 31]] as const) {
      bar.setType(type);
      bar.setTo(new Date(2099, 0, 1));
      settle();
      expect(days(lastSearch())).toBe(max);
    }
  }));

  it('still searches after a failed search', fakeAsync(() => {
    spyOn(console, 'error');
    answer.error(new Error('offline'));
    fixture.detectChanges();
    expect(showError).toHaveBeenCalled();
    bar.setType('orderNumber');
    settle();
    reply([5]);
    expect(rows()).toEqual([5]);
  }));
});
