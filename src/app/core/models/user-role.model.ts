/**
 * Roles on users/{uid}.roles. Feature permissions say what a user may open;
 * roles say what a user *is* (a sales rep, the platform admin), which some
 * modules and settings use (sales-rep lists and letters, auto-accept of late
 * changes in the company's reservation settings).
 */
export interface UserRoleOption {
  value: string;
  label: string;
  description: string;
  /** Only a platform admin may grant or remove it (enforced in Firestore rules too). */
  superAdminOnly?: boolean;
}

export const SUPER_ADMIN_ROLE = 'superadmin';

export const USER_ROLES: UserRoleOption[] = [
  {
    value: 'salesrep',
    label: 'Sales rep',
    description: 'Listed as a sales rep: hotels, meetings, own bookings and payments, guest letters.',
  },
  {
    value: SUPER_ADMIN_ROLE,
    label: 'Platform admin',
    description: 'Sees and manages every company. Only a platform admin can grant it.',
    superAdminOnly: true,
  },
];
