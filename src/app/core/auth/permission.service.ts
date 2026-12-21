import { Injectable, inject } from '@angular/core';
import { map, Observable } from 'rxjs';
import { UserProfileService } from './user-profile.service';
import { AccessLevel, AccessLevelWeight } from '../models/user-profile.model';
import { SUPER_ADMIN_ROLE } from '../models/user-role.model';

@Injectable({ providedIn: 'root' })
export class PermissionService {
  private userProfileService = inject(UserProfileService);

  /**
   * Checks if the current user has AT LEAST the required access level for a feature.
   */
  hasAccess(feature: string, requiredLevel: AccessLevel): Observable<boolean> {
    return this.userProfileService.userProfile$.pipe(
      map((profile) => {
        // If no profile or no permissions, default to 'none'
        if (!profile || !profile.permissions) return false;

        const userLevelStr = profile.permissions[feature] || 'none';

        // Compare the numeric weights
        const userWeight = AccessLevelWeight[userLevelStr];
        const requiredWeight = AccessLevelWeight[requiredLevel];

        return userWeight >= requiredWeight;
      }),
    );
  }

  /**
   * Company admin (admin on 'app-features', as the Cloud Functions check) or platform admin
   * (the superadmin role).
   */
  isAdmin(): Observable<boolean> {
    return this.userProfileService.userProfile$.pipe(
      map(
        (profile) =>
          !!profile &&
          (profile.roles?.includes(SUPER_ADMIN_ROLE) || profile.permissions?.['app-features'] === 'admin'),
      ),
    );
  }
}
