import { Routes } from '@angular/router';
import { authGuard, b2bGuard } from './core/auth/auth-guard';
import { featureGuard } from '@core/auth/feature.guard';
import { homeGuard } from '@core/auth/home.guard';
import { extensionRoutes } from './core/extension-points/extension.guard';
import { ALL_EXTENSIONS } from './extensions';
import { unsavedChangesGuard } from './core/guards/unsaved-changes.guard';

export const routes: Routes = [
  {
    path: '',
    redirectTo: 'home',
    pathMatch: 'full',
  },
  {
    path: 'home',
    loadComponent: () => import('./features/home/home').then((m) => m.HomeComponent),
    canActivate: [authGuard, homeGuard],
    data: { breadcrumb: 'Home' },
  },
  {
    path: 'login',
    loadComponent: () => import('./features/login/login').then((m) => m.LoginComponent),
    data: {
      showHeader: false,
      showSidenav: false,
    },
  },
  {
    path: 'register',
    loadComponent: () => import('./features/register/register').then((m) => m.RegisterComponent),
    data: {
      showHeader: false,
      showSidenav: false,
    },
  },
  {
    path: 'forgot-password',
    loadComponent: () =>
      import('./features/forgot-password/forgot-password').then((m) => m.ForgotPasswordComponent),
    data: {
      showHeader: false,
      showSidenav: false,
    },
  },
  {
    path: 'b2b-pricing',
    canActivate: [authGuard, b2bGuard],
    loadComponent: () =>
      import('./features/b2b-pricing/b2b-pricing').then((m) => m.B2bPricingComponent),
    data: { breadcrumb: 'Accommodation Prices' },
  },
  {
    path: 'partners',
    canActivate: [authGuard],
    data: { breadcrumb: 'Partners' },
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/partners/partner-list/partner-list').then(
            (m) => m.PartnerListComponent,
          ),
      },
      {
        path: 'new',
        loadComponent: () =>
          import('./features/partners/partner-edit/partner-edit').then(
            (m) => m.PartnerEditComponent,
          ),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        loadComponent: () =>
          import('./features/partners/partner-edit/partner-edit').then(
            (m) => m.PartnerEditComponent,
          ),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'hotels',
    canActivate: [authGuard],
    data: { breadcrumb: 'Hotels' },
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/hotels/hotel-list/hotel-list').then((m) => m.HotelListComponent),
      },
      {
        path: 'new',
        loadComponent: () =>
          import('./features/hotels/hotel-edit/hotel-edit').then((m) => m.HotelEditComponent),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        loadComponent: () =>
          import('./features/hotels/hotel-edit/hotel-edit').then((m) => m.HotelEditComponent),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'guests',
    canActivate: [authGuard],
    data: { breadcrumb: 'Guests' },
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/guests/guest-list/guest-list').then((m) => m.GuestListComponent),
      },
      {
        path: 'new',
        loadComponent: () =>
          import('./features/guests/guest-edit/guest-edit').then((m) => m.GuestEditComponent),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        loadComponent: () =>
          import('./features/guests/guest-edit/guest-edit').then((m) => m.GuestEditComponent),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'products',
    canActivate: [authGuard],
    data: { breadcrumb: 'Products' },
    children: [
      {
        path: '',
        canActivate: [featureGuard('products', 'readonly')],
        loadComponent: () =>
          import('./features/products/product-list/product-list').then(
            (m) => m.ProductListComponent,
          ),
      },
      {
        path: 'new',
        canActivate: [featureGuard('products', 'user')],
        loadComponent: () =>
          import('./features/products/product-edit/product-edit').then(
            (m) => m.ProductEditComponent,
          ),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        canActivate: [featureGuard('products', 'user')],
        loadComponent: () =>
          import('./features/products/product-edit/product-edit').then(
            (m) => m.ProductEditComponent,
          ),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'pricelists',
    canActivate: [authGuard],
    data: { breadcrumb: 'Pricelists' },
    children: [
      {
        path: '',
        // Viewing the list requires 'readonly' access
        canActivate: [featureGuard('pricelists', 'readonly')],
        loadComponent: () =>
          import('./features/pricelists/pricelist-list/pricelist-list').then(
            (m) => m.PricelistListComponent,
          ),
      },
      {
        path: 'new',
        // Creating a new one requires standard 'user' access
        canActivate: [featureGuard('pricelists', 'user')],
        loadComponent: () =>
          import('./features/pricelists/pricelist-edit/pricelist-edit').then(
            (m) => m.PricelistEditComponent,
          ),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        // Editing requires standard 'user' access
        canActivate: [featureGuard('pricelists', 'user')],
        loadComponent: () =>
          import('./features/pricelists/pricelist-edit/pricelist-edit').then(
            (m) => m.PricelistEditComponent,
          ),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'users',
    canActivate: [authGuard],
    data: { breadcrumb: 'Users' },
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/users/user-list/user-list').then((m) => m.UserListComponent),
      },
      {
        path: 'new',
        loadComponent: () =>
          import('./features/users/user-edit/user-edit').then((m) => m.UserEditComponent),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        loadComponent: () =>
          import('./features/users/user-edit/user-edit').then((m) => m.UserEditComponent),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'sales-orders',
    canActivate: [authGuard],
    data: { breadcrumb: 'Sales Orders' },
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/sales-orders/pages/sales-order-list/sales-order-list').then(
            (m) => m.SalesOrderListComponent,
          ),
      },
      {
        path: 'new',
        loadComponent: () =>
          import('./features/sales-orders/pages/sales-order-edit/sales-order-edit').then(
            (m) => m.SalesOrderEditComponent,
          ),
        data: { breadcrumb: 'Create' },
        canDeactivate: [unsavedChangesGuard],
      },
      {
        path: 'edit/:id',
        loadComponent: () =>
          import('./features/sales-orders/pages/sales-order-edit/sales-order-edit').then(
            (m) => m.SalesOrderEditComponent,
          ),
        data: { breadcrumb: 'Edit' },
        canDeactivate: [unsavedChangesGuard],
      },
      {
        // Printable: no header or side menu.
        path: ':id/invoice',
        loadComponent: () =>
          import('./features/sales-orders/pages/sales-order-print/sales-order-print').then(
            (m) => m.SalesOrderPrintComponent,
          ),
        data: { breadcrumb: 'Invoice', doc: 'invoice', showHeader: false, showSidenav: false },
      },
      {
        path: ':id/credit-note/:creditNoteId',
        loadComponent: () =>
          import('./features/credit-notes/credit-note-print/credit-note-print').then(
            (m) => m.CreditNotePrintComponent,
          ),
        data: { breadcrumb: 'Credit note', showHeader: false, showSidenav: false },
      },
      {
        path: ':id/vouchers',
        loadComponent: () =>
          import('./features/sales-orders/pages/sales-order-print/sales-order-print').then(
            (m) => m.SalesOrderPrintComponent,
          ),
        data: { breadcrumb: 'Vouchers', doc: 'vouchers', showHeader: false, showSidenav: false },
      },
    ],
  },
  {
    // Sales reps: bookings, payments, expenses, hand-overs. Feature key 'sales-reps'
    // ('user' for reps, 'admin' to manage every rep and the hotel assignment).
    path: 'sales-reps',
    canActivate: [authGuard],
    data: { breadcrumb: 'Sales reps' },
    children: [
      {
        path: '',
        canActivate: [featureGuard('sales-reps', 'user')],
        loadComponent: () =>
          import('./features/sales-reps/sales-rep-page/sales-rep-page').then(
            (m) => m.SalesRepPageComponent,
          ),
      },
      {
        path: 'meetings',
        canActivate: [featureGuard('sales-reps', 'user')],
        loadComponent: () =>
          import('./features/sales-reps/meetings/meetings-page').then((m) => m.MeetingsPageComponent),
        data: { breadcrumb: 'Welcome meetings' },
      },
      {
        path: 'departures',
        canActivate: [featureGuard('sales-reps', 'user')],
        loadComponent: () =>
          import('./features/sales-reps/departures/departures-page').then(
            (m) => m.DeparturesPageComponent,
          ),
        data: { breadcrumb: 'Departure letters' },
      },
      {
        // Printable letters: no header or side menu.
        path: 'letters/:kind',
        canActivate: [featureGuard('sales-reps', 'user')],
        loadComponent: () =>
          import('./features/sales-reps/letters/letters-print').then((m) => m.LettersPrintComponent),
        data: { breadcrumb: 'Letters', showHeader: false, showSidenav: false },
      },
      {
        path: 'hotels',
        canActivate: [featureGuard('sales-reps', 'admin')],
        loadComponent: () =>
          import('./features/sales-reps/hotel-assignment/hotel-assignment').then(
            (m) => m.HotelAssignmentComponent,
          ),
        data: { breadcrumb: 'Hotels per rep' },
      },
    ],
  },
  // --- Accounting: daily finance lists (feature key: accounting) ---
  {
    path: 'accounting',
    canActivate: [authGuard],
    data: { breadcrumb: 'Accounting' },
    children: [
      {
        path: '',
        canActivate: [featureGuard('accounting', 'readonly')],
        loadComponent: () =>
          import('./features/accounting/accounting-page/accounting-page').then((m) => m.AccountingPageComponent),
      },
      // Grouped invoices to partners (one invoice per month or per file).
      {
        path: 'group-invoices',
        canActivate: [featureGuard('accounting', 'readonly')],
        data: { breadcrumb: 'Grouped invoices' },
        loadComponent: () =>
          import('./features/group-invoices/group-invoice-list/group-invoice-list').then((m) => m.GroupInvoiceListComponent),
      },
      {
        path: 'group-invoices/new',
        canActivate: [featureGuard('accounting', 'user')],
        data: { breadcrumb: 'New grouped invoices' },
        loadComponent: () =>
          import('./features/group-invoices/group-invoice-create/group-invoice-create').then((m) => m.GroupInvoiceCreateComponent),
      },
      {
        path: 'group-invoices/:id',
        canActivate: [featureGuard('accounting', 'readonly')],
        data: { breadcrumb: 'Grouped invoice' },
        loadComponent: () =>
          import('./features/group-invoices/group-invoice-edit/group-invoice-edit').then((m) => m.GroupInvoiceEditComponent),
      },
      {
        path: 'group-invoices/:id/print',
        canActivate: [featureGuard('accounting', 'readonly')],
        data: { showHeader: false, showSidenav: false },
        loadComponent: () =>
          import('./features/group-invoices/group-invoice-print/group-invoice-print').then((m) => m.GroupInvoicePrintComponent),
      },
    ],
  },
  // --- Purchase orders to suppliers (feature key: purchase-orders) ---
  {
    path: 'purchase-orders',
    canActivate: [authGuard],
    data: { breadcrumb: 'Purchase orders' },
    children: [
      {
        path: '',
        canActivate: [featureGuard('purchase-orders', 'readonly')],
        loadComponent: () =>
          import('./features/purchase-orders/purchase-order-list/purchase-order-list').then(
            (m) => m.PurchaseOrderListComponent,
          ),
      },
      {
        path: 'generate',
        canActivate: [featureGuard('purchase-orders', 'user')],
        loadComponent: () =>
          import('./features/purchase-orders/purchase-order-generate/purchase-order-generate').then(
            (m) => m.PurchaseOrderGenerateComponent,
          ),
        data: { breadcrumb: 'Generate' },
      },
      {
        path: 'new',
        canActivate: [featureGuard('purchase-orders', 'user')],
        loadComponent: () =>
          import('./features/purchase-orders/purchase-order-edit/purchase-order-edit').then(
            (m) => m.PurchaseOrderEditComponent,
          ),
        data: { breadcrumb: 'New' },
      },
      {
        path: 'edit/:id',
        canActivate: [featureGuard('purchase-orders', 'readonly')],
        loadComponent: () =>
          import('./features/purchase-orders/purchase-order-edit/purchase-order-edit').then(
            (m) => m.PurchaseOrderEditComponent,
          ),
        data: { breadcrumb: 'Edit' },
      },
      {
        // Printable: no header or side menu.
        path: ':id/print',
        canActivate: [featureGuard('purchase-orders', 'readonly')],
        loadComponent: () =>
          import('./features/purchase-orders/purchase-order-print/purchase-order-print').then(
            (m) => m.PurchaseOrderPrintComponent,
          ),
        data: { breadcrumb: 'Print', showHeader: false, showSidenav: false },
      },
    ],
  },
  // --- Flight schedule (feature key: flights) ---
  {
    path: 'flights',
    canActivate: [authGuard, featureGuard('flights', 'readonly')],
    loadComponent: () =>
      import('./features/flights/flight-list/flight-list').then((m) => m.FlightListComponent),
    data: { breadcrumb: 'Flights' },
  },
  // --- Airport desk (feature key: airport) ---
  {
    path: 'airport',
    canActivate: [authGuard],
    data: { breadcrumb: 'Airport desk' },
    children: [
      {
        path: '',
        canActivate: [featureGuard('airport', 'readonly')],
        loadComponent: () =>
          import('./features/airport/airport-page/airport-page').then((m) => m.AirportPageComponent),
      },
      {
        // Printable sheet / name boards: no header or side menu.
        path: 'print',
        canActivate: [featureGuard('airport', 'readonly')],
        loadComponent: () =>
          import('./features/airport/airport-print/airport-print').then((m) => m.AirportPrintComponent),
        data: { breadcrumb: 'Print', showHeader: false, showSidenav: false },
      },
    ],
  },
  // --- Own planning (feature keys: planning, vehicles, drivers) ---
  {
    path: 'planning',
    canActivate: [authGuard],
    data: { breadcrumb: 'Planning' },
    children: [
      {
        path: '',
        canActivate: [featureGuard('planning', 'readonly')],
        loadComponent: () =>
          import('./features/planning/planning-board/planning-board').then(
            (m) => m.PlanningBoardComponent,
          ),
      },
      {
        // Printable: no header or side menu.
        path: 'driver-sheet',
        canActivate: [featureGuard('planning', 'readonly')],
        loadComponent: () =>
          import('./features/planning/driver-sheet/driver-sheet').then(
            (m) => m.DriverSheetComponent,
          ),
        data: { breadcrumb: 'Driver sheet', showHeader: false, showSidenav: false },
      },
    ],
  },
  {
    path: 'vehicles',
    canActivate: [authGuard],
    data: { breadcrumb: 'Vehicles' },
    children: [
      {
        path: '',
        canActivate: [featureGuard('vehicles', 'readonly')],
        loadComponent: () =>
          import('./features/planning/vehicles/vehicle-list').then((m) => m.VehicleListComponent),
      },
      {
        path: 'new',
        canActivate: [featureGuard('vehicles', 'user')],
        loadComponent: () =>
          import('./features/planning/vehicles/vehicle-edit').then((m) => m.VehicleEditComponent),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        canActivate: [featureGuard('vehicles', 'user')],
        loadComponent: () =>
          import('./features/planning/vehicles/vehicle-edit').then((m) => m.VehicleEditComponent),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  // --- Employees (feature key: employees) ---
  {
    path: 'employees',
    canActivate: [authGuard],
    data: { breadcrumb: 'Employees' },
    children: [
      {
        path: '',
        canActivate: [featureGuard('employees', 'readonly')],
        loadComponent: () =>
          import('./features/employees/employee-list/employee-list').then((m) => m.EmployeeListComponent),
      },
      {
        path: 'new',
        canActivate: [featureGuard('employees', 'user')],
        loadComponent: () =>
          import('./features/employees/employee-edit/employee-edit').then((m) => m.EmployeeEditComponent),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        canActivate: [featureGuard('employees', 'user')],
        loadComponent: () =>
          import('./features/employees/employee-edit/employee-edit').then((m) => m.EmployeeEditComponent),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  // --- Staff transfers (feature key: staff-transfers) ---
  {
    path: 'staff-transfers',
    canActivate: [authGuard, featureGuard('staff-transfers', 'readonly')],
    data: { breadcrumb: 'Staff transfers' },
    loadComponent: () =>
      import('./features/staff-transfers/staff-transfer-list/staff-transfer-list').then(
        (m) => m.StaffTransferListComponent,
      ),
  },
  {
    path: 'guides',
    canActivate: [authGuard],
    data: { breadcrumb: 'Guides' },
    children: [
      {
        path: '',
        canActivate: [featureGuard('guides', 'readonly')],
        loadComponent: () =>
          import('./features/planning/guides/guide-list').then((m) => m.GuideListComponent),
      },
      {
        path: 'new',
        canActivate: [featureGuard('guides', 'user')],
        loadComponent: () =>
          import('./features/planning/guides/guide-edit').then((m) => m.GuideEditComponent),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        canActivate: [featureGuard('guides', 'user')],
        loadComponent: () =>
          import('./features/planning/guides/guide-edit').then((m) => m.GuideEditComponent),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'drivers',
    canActivate: [authGuard],
    data: { breadcrumb: 'Drivers' },
    children: [
      {
        path: '',
        canActivate: [featureGuard('drivers', 'readonly')],
        loadComponent: () =>
          import('./features/planning/drivers/driver-list').then((m) => m.DriverListComponent),
      },
      {
        path: 'new',
        canActivate: [featureGuard('drivers', 'user')],
        loadComponent: () =>
          import('./features/planning/drivers/driver-edit').then((m) => m.DriverEditComponent),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        canActivate: [featureGuard('drivers', 'user')],
        loadComponent: () =>
          import('./features/planning/drivers/driver-edit').then((m) => m.DriverEditComponent),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    // Path must match the app-feature key so the sidenav entry links here.
    path: 'operations',
    canActivate: [authGuard, featureGuard('operations', 'readonly')],
    loadComponent: () =>
      import('./features/operations/operations-page/operations-page').then(
        (m) => m.OperationsPageComponent,
      ),
    data: { breadcrumb: 'Operations' },
  },
  {
    // Path must match the app-feature key so the sidenav entry links here.
    path: 'reservation-dispatch',
    canActivate: [authGuard, featureGuard('reservation-dispatch', 'readonly')],
    loadComponent: () =>
      import('./features/reservations/reservation-dispatch/reservation-dispatch').then(
        (m) => m.ReservationDispatchComponent,
      ),
    data: { breadcrumb: 'Dispatch' },
  },
  {
    // Path must match the app-feature key so the sidenav entry links here.
    path: 'reservation-changes',
    canActivate: [authGuard, featureGuard('reservation-changes', 'readonly')],
    loadComponent: () =>
      import('./features/reservations/reservation-change-list/reservation-change-list').then(
        (m) => m.ReservationChangeListComponent,
      ),
    data: { breadcrumb: 'Pending Changes' },
  },
  {
    path: 'accommodations',
    canActivate: [authGuard],
    data: { breadcrumb: 'Accommodations' },
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/accommodations/accommodation-list/accommodation-list').then(
            (m) => m.AccommodationListComponent,
          ),
      },
      {
        path: 'merchants',
        loadComponent: () =>
          import('./features/accommodations/merchant-hotel-list/merchant-hotel-list').then(
            (m) => m.MerchantHotelListComponent,
          ),
        data: { breadcrumb: 'Merchants & Hotels' },
      },
      {
        path: 'new',
        loadComponent: () =>
          import('./features/accommodations/accommodation-edit/accommodation-edit').then(
            (m) => m.AccommodationEditComponent,
          ),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        loadComponent: () =>
          import('./features/accommodations/accommodation-edit/accommodation-edit').then(
            (m) => m.AccommodationEditComponent,
          ),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'items',
    canActivate: [authGuard],
    data: { breadcrumb: 'Items' },
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/items/item-list/item-list').then((m) => m.ItemListComponent),
      },
      {
        path: 'new',
        loadComponent: () =>
          import('./features/items/item-edit/item-edit').then((m) => m.ItemEditComponent),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        loadComponent: () =>
          import('./features/items/item-edit/item-edit').then((m) => m.ItemEditComponent),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'add-ons',
    canActivate: [authGuard],
    data: { breadcrumb: 'Add-ons' },
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/add-ons/add-on-list/add-on-list').then((m) => m.AddOnListComponent),
      },
      {
        path: 'new',
        loadComponent: () =>
          import('./features/add-ons/add-on-edit/add-on-edit').then((m) => m.AddOnEditComponent),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        loadComponent: () =>
          import('./features/add-ons/add-on-edit/add-on-edit').then((m) => m.AddOnEditComponent),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'vehicle-categories',
    canActivate: [authGuard],
    data: { breadcrumb: 'Vehicle Categories' },
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/vehicle-categories/vehicle-category-list/vehicle-category-list').then(
            (m) => m.VehicleCategoryListComponent,
          ),
      },
      {
        path: 'new',
        loadComponent: () =>
          import('./features/vehicle-categories/vehicle-category-edit/vehicle-category-edit').then(
            (m) => m.VehicleCategoryEditComponent,
          ),
        data: { breadcrumb: 'Create' },
      },
      {
        path: 'edit/:id',
        loadComponent: () =>
          import('./features/vehicle-categories/vehicle-category-edit/vehicle-category-edit').then(
            (m) => m.VehicleCategoryEditComponent,
          ),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  {
    path: 'admin/import',
    // authGuard also keeps B2B partner accounts out; add an adminGuard here if needed
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/migration/migration-page/migration-page').then(
        (m) => m.MigrationPageComponent,
      ),
  },
  {
    path: 'app-features',
    canActivate: [authGuard],
    data: { breadcrumb: 'System Features' },
    children: [
      {
        path: '',
        // Require at least admin to even see the settings page
        canActivate: [featureGuard('app-features', 'admin')],
        loadComponent: () =>
          import('./features/app-features/app-feature-list/app-feature-list').then(
            (m) => m.AppFeatureListComponent,
          ),
      },
      {
        path: 'new',
        canActivate: [featureGuard('app-features', 'admin')],
        loadComponent: () =>
          import('./features/app-features/app-feature-edit/app-feature-edit').then(
            (m) => m.AppFeatureEditComponent,
          ),
        data: { breadcrumb: 'New' },
      },
      {
        path: 'edit/:id',
        canActivate: [featureGuard('app-features', 'admin')],
        loadComponent: () =>
          import('./features/app-features/app-feature-edit/app-feature-edit').then(
            (m) => m.AppFeatureEditComponent,
          ),
        data: { breadcrumb: 'Edit' },
      },
    ],
  },
  // Pages of optional extensions under /ext/<key>/ (guarded by the company's enabled switch).
  ...extensionRoutes(ALL_EXTENSIONS),
  { path: '**', redirectTo: 'home' }, // Wildcard route
];
