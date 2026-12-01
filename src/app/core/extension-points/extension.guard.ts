import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { map, take } from 'rxjs/operators';

import { authGuard } from '../auth/auth-guard';
import { NotificationService } from '../services/notification.service';
import { AppExtension } from './extension.model';
import { ExtensionService } from './extension.service';

/** Lets the route through only when the extension is enabled for the user's company. */
export const extensionGuard = (key: string): CanActivateFn => {
  return () => {
    const extensionService = inject(ExtensionService);
    const router = inject(Router);
    const notification = inject(NotificationService);

    return extensionService.isEnabled$(key).pipe(
      take(1),
      map((enabled) => {
        if (enabled) return true;
        notification.showError('This feature is not enabled for your company.');
        return router.parseUrl('/home');
      }),
    );
  };
};

/** Mounts each extension's pages under /ext/<key>/, behind auth and its enabled switch. */
export function extensionRoutes(extensions: AppExtension[]): Routes {
  return extensions
    .filter((e) => e.routes?.length)
    .map((e) => ({
      path: `ext/${e.key}`,
      canActivate: [authGuard, extensionGuard(e.key)],
      data: { breadcrumb: e.label },
      children: e.routes!,
    }));
}
