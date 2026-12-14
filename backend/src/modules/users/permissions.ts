/**
 * Every fine-grained admin permission the platform knows. The database stores only the KEY (`admin_role_permissions`);
 * what a key means lives here, next to the endpoints that enforce it. Each phase adds the keys for its own modules,
 * so this list only ever names permissions that something actually checks.
 *
 * Super Admin holds every permission implicitly and is the only role that can manage roles and admin accounts.
 */
export interface PermissionDefinition {
  key: string;
  group: string;
  description: string;
}

export const PERMISSION_DEFINITIONS = [
  { key: 'settings.read', group: 'Platform settings', description: 'View platform settings' },
  { key: 'settings.write', group: 'Platform settings', description: 'Change platform settings' },
  { key: 'audit.read', group: 'Audit', description: 'View the audit log' },
  { key: 'catalogue.read', group: 'Catalogue', description: 'View services, prices, tractor brands and models, time slots' },
  { key: 'catalogue.write', group: 'Catalogue', description: 'Create and change services, prices, tractor models and time slots' },
  { key: 'customers.read', group: 'People', description: 'View customers and their tractors' },
  { key: 'customers.manage', group: 'People', description: 'Suspend or reactivate customers' },
  { key: 'mechanics.read', group: 'People', description: 'View mechanics and their profiles' },
  { key: 'mechanics.approve', group: 'People', description: 'Approve, reject, suspend or reinstate mechanics' },
  { key: 'bookings.read', group: 'Bookings', description: 'View bookings, offers and job details' },
  { key: 'bookings.manage', group: 'Bookings', description: 'Assign mechanics, re-dispatch, cancel and override completion' },
  { key: 'invoices.read', group: 'Money', description: 'View invoices' },
  { key: 'payments.read', group: 'Money', description: 'View payments and the mechanic ledger' },
  { key: 'payments.manage', group: 'Money', description: 'Confirm cash payments' },
  { key: 'settlements.read', group: 'Money', description: 'View settlements' },
  { key: 'settlements.run', group: 'Money', description: 'Create, approve and mark settlements paid' },
  { key: 'reports.view', group: 'Reports', description: 'View the dashboard overview and reports' },
  { key: 'usage.manage', group: 'Reports', description: 'Correct, withdraw or confirm tractor engine-hour readings' },
  { key: 'notifications.read', group: 'Messaging', description: 'View recommendations, customer messages and their delivery figures' },
  { key: 'notifications.send', group: 'Messaging', description: 'Write, schedule, send and cancel customer messages; draft recommendations' },
  { key: 'notifications.approve', group: 'Messaging', description: 'Approve recommendations and maintenance suggestions before they reach customers' },
  { key: 'support.read', group: 'Support', description: 'View complaints and help requests from customers and mechanics' },
  { key: 'support.manage', group: 'Support', description: 'Answer, resolve or close complaints and help requests' },
] as const satisfies readonly PermissionDefinition[];

export type PermissionKey = (typeof PERMISSION_DEFINITIONS)[number]['key'];

const KEYS: ReadonlySet<string> = new Set(PERMISSION_DEFINITIONS.map((p) => p.key));

export function isPermissionKey(value: string): value is PermissionKey {
  return KEYS.has(value);
}
