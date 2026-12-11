import { RequestKind } from '../../generated/prisma/client.js';

/** What the customer chose on the first screen, in words every screen and notification uses the same way. */
export const REQUEST_KIND_LABEL: Readonly<Record<RequestKind, string>> = {
  [RequestKind.SERVICING]: 'Tractor servicing',
  [RequestKind.REPAIR]: 'Tractor repair',
  [RequestKind.SPARE_PARTS]: 'Spare parts purchase',
  [RequestKind.LUBRICANTS]: 'Engine oil / lubricants',
  [RequestKind.OTHER]: 'Other request',
};

/** Only servicing and repair can be booked from the priced catalogue; the rest are handled by the team by hand. */
export const CAN_HAVE_PRICED_SERVICES: readonly RequestKind[] = [RequestKind.SERVICING, RequestKind.REPAIR];
