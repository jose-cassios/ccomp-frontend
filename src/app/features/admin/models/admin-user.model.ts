/** Matches the UserDTO returned by the administrative user endpoints. */
export interface AdminUser {
  id: string;
  name: string;
  email_address: string;
  status_account: AdminUserStatus;
  role: ApiUserRole;
  created_at: string;
  updated_at: string;
}

export type AdminUserStatus = 'ACTIVE' | 'DEACTIVATED' | 'BLOCKED';

export interface AdminUserSearchFilter {
  search_term?: string;
  status_account?: AdminUserStatus;
  role?: ApiUserRole;
}

export interface AdminUsersPage {
  content: AdminUser[];
  next_cursor: string | null;
  previous_cursor: string | null;
}

export interface AdminMessageResponse {
  response: string;
}

/** Exact enum accepted by the user-role endpoints. */
export type ApiUserRole = 'ADMIN' | 'MODERATOR' | 'STAFF' | 'USER';

export const USER_ROLE_OPTIONS: ReadonlyArray<{ value: ApiUserRole; label: string }> = [
  { value: 'USER', label: 'Usuário' },
  { value: 'STAFF', label: 'Equipe' },
  { value: 'MODERATOR', label: 'Moderador' },
  { value: 'ADMIN', label: 'Administrador' },
];
