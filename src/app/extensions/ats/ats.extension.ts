import { AppExtension } from '../../core/extension-points/extension.model';
import { ATS_EXTENSION_KEY } from './ats.model';

/**
 * Kreola-specific: hands reservations of paired products to ATS for planning.
 * Enable per company with companies/{id}.extensions.ats = { enabled: true, partnerId: '<ATS partner id>' }.
 */
export const atsExtension: AppExtension = {
  key: ATS_EXTENSION_KEY,
  label: 'ATS',
  description: 'Send reservations of paired products to ATS for planning.',

  dispatchAction: () => import('./ats-dispatch-action').then((m) => m.AtsDispatchAction),
  productPanel: () =>
    import('./ats-product-panel/ats-product-panel').then((m) => m.AtsProductPanelComponent),

  routes: [
    { path: '', redirectTo: 'catalog', pathMatch: 'full' },
    {
      path: 'catalog',
      loadComponent: () =>
        import('./ats-catalog-page/ats-catalog-page').then((m) => m.AtsCatalogPageComponent),
      data: { breadcrumb: 'Catalog' },
    },
  ],
};
