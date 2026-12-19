import { Component, EventEmitter, inject, Output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonModule } from '@angular/material/button';
import { AuthService } from '../auth/auth.service';
import { Router, RouterModule } from '@angular/router';
import { CommonModule } from '@angular/common';
import { MatMenuModule } from '@angular/material/menu';
import { MatDividerModule } from '@angular/material/divider';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Observable, map } from 'rxjs';
import { UserProfile } from '../models/user-profile.model';
import { USER_ROLES } from '../models/user-role.model';
import { HasAccessDirective } from '@shared/directives/has-access.directive';
import { GuestSearchComponent } from '@features/guests/guest-search/guest-search';

/** What the header shows about the signed-in user. */
interface HeaderUser {
  name: string;
  email: string;
  initials: string;
  role: string | null;
  organisation: string | null;
}

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/);
  const last = words.length > 1 ? words[words.length - 1] : '';
  return (words[0].charAt(0) + last.charAt(0)).toUpperCase();
}

function toHeaderUser(profile: UserProfile): HeaderUser {
  const name = profile.displayName || profile.email || 'Account';
  return {
    name,
    email: profile.email,
    initials: initialsOf(name),
    role: USER_ROLES.filter((role) => profile.roles?.includes(role.value)).pop()?.label ?? null,
    // B2B partner accounts work for their merchant, not for the company that hosts them.
    organisation: profile.b2bMerchantName || profile.companyName || null,
  };
}

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    MatIconModule,
    MatToolbarModule,
    MatButtonModule,
    MatMenuModule,
    MatDividerModule,
    MatTooltipModule,
    HasAccessDirective,
    GuestSearchComponent,
  ],
  templateUrl: './header.html',
  styleUrl: './header.scss',
})
export class HeaderComponent {
  @Output() toggleSidenav = new EventEmitter<void>();
  private authService = inject(AuthService);
  private router = inject(Router);

  user$: Observable<HeaderUser | null> = this.authService.userProfileState$.pipe(
    map((profile) => (profile ? toHeaderUser(profile) : null)),
  );

  onToggleSidenav() {
    this.toggleSidenav.emit();
  }

  async logout() {
    try {
      await this.authService.logout();
      this.router.navigate(['/login']);
    } catch (error) {
      console.error('Error logging out:', error);
    }
  }
}
