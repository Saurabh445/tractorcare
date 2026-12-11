export interface SessionUser {
  id: string;
  role: string; // 'ADMIN' or 'SUPER_ADMIN' today
  email: string | null;
  permissions: string[];
}
