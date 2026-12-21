import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { combineLatest, map, take } from 'rxjs';
import { SUPER_ADMIN_ROLE } from '../models/user-role.model';
import { AccessLevelWeight } from '../models/user-profile.model';
import { AppFeatureService } from '../services/app-feature.service';
import { UserProfileService } from './user-profile.service';

// Features whose page refused this user (featureGuard sends them back to /home): never pick
// them again, or /home and that page would redirect to each other forever.
const denied = { userId: null as string | null, keys: new Set<string>() };

export function markFeatureDenied(userId: string | undefined, feature: string): void {
  if (!userId) return;
  if (denied.userId !== userId) denied.keys.clear();
  denied.userId = userId;
  denied.keys.add(feature);
}

/**
 * The dashboard on /home is for company admins and platform admins only. Everyone else is
 * sent to the first module of the side menu they may open (same order and access rule as
 * the menu). With no such module they stay on /home, which then shows a welcome message.
 */
export const homeGuard: CanActivateFn = () => {
  const router = inject(Router);

  return combineLatest([
    inject(UserProfileService).userProfile$.pipe(take(1)),
    inject(AppFeatureService).getAll().pipe(take(1)),
  ]).pipe(
    map(([profile, features]) => {
      if (!profile) return true;
      const isAdmin =
        profile.roles?.includes(SUPER_ADMIN_ROLE) || profile.permissions?.['app-features'] === 'admin';
      if (isAdmin) return true;

      // Only keys with a route of their own: an unknown path falls back to /home and would loop.
      const routed = new Set(router.config.map((r) => r.path));
      const refused = denied.userId === profile.id ? denied.keys : new Set<string>();
      const first = features
        .filter((f) => f.isActive && routed.has(f.key) && !refused.has(f.key))
        .filter((f) => AccessLevelWeight[profile.permissions?.[f.key] ?? 'none'] >= AccessLevelWeight.readonly)
        .sort((a, b) => (a.order || 0) - (b.order || 0))[0];

      return first ? router.parseUrl('/' + first.key) : true;
    }),
  );
};
