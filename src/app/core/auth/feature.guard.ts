import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { combineLatest } from 'rxjs';
import { map, take } from 'rxjs/operators';
import { PermissionService } from './permission.service';
import { UserProfileService } from './user-profile.service';
import { markFeatureDenied } from './home.guard';
import { AccessLevel } from '../models/user-profile.model';
import { NotificationService } from '../services/notification.service';

// This is a factory function that returns a CanActivateFn
export const featureGuard = (feature: string, requiredLevel: AccessLevel): CanActivateFn => {
  return () => {
    const permissionService = inject(PermissionService);
    const router = inject(Router);
    const notification = inject(NotificationService); // Optional: to show a toast
    const userProfileService = inject(UserProfileService);

    return combineLatest([
      permissionService.hasAccess(feature, requiredLevel),
      userProfileService.userProfile$,
    ]).pipe(
      take(1),
      map(([isAuthorized, profile]) => {
        if (isAuthorized) return true;

        // So the /home redirect for non-admins doesn't send them straight back here.
        markFeatureDenied(profile?.id, feature);
        notification.showError("You don't have permission to access this page.");
        return router.parseUrl('/home'); // Redirect unauthorized users to home
      }),
    );
  };
};
