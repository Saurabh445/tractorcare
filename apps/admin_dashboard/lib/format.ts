const TZ = 'Asia/Kolkata'; // business time; provisional (setting business.utc_offset_minutes)

export const rupees = (v: string | number | null | undefined): string => {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  const sign = n < 0 ? '−' : '';
  return `${sign}₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const dateTime = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleString('en-IN', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';

export const dateOnly = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleDateString('en-IN', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' }) : '—';

export const shortDay = (ymd: string): string => new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' });

export const words = (s: string | null | undefined): string => (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : '—');

/** What a booking status means to the person running operations. REQUESTED is a new request waiting for a mechanic. */
export const bookingStatusLabel = (status: string): string => (status === 'REQUESTED' ? 'New request' : words(status));

/** A link that opens the job location in a map. */
export const mapsUrl = (lat: number | null | undefined, lng: number | null | undefined): string | null =>
  typeof lat === 'number' && typeof lng === 'number' ? `https://www.google.com/maps?q=${lat},${lng}` : null;

/** brand: TractorMitra red, for what is waiting on someone's action. */
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'brand';

export const bookingTone = (status: string): Tone => {
  switch (status) {
    // Red: waiting on someone. Green: done or under way. Grey: closed.
    case 'COMPLETED': return 'success';
    case 'CANCELLED': return 'neutral';
    case 'REQUESTED': case 'SEARCHING': case 'UNASSIGNED': case 'AWAITING_APPROVAL': return 'brand';
    case 'COMPLETION_PENDING': return 'warning';
    default: return 'info';
  }
};
export const statusTone = (status: string): Tone => {
  if (['APPROVED', 'ACTIVE', 'SUCCEEDED', 'ISSUED', 'PAID', 'COMPLETED'].includes(status)) return 'success';
  if (['REJECTED', 'SUSPENDED', 'FAILED', 'VOID', 'CANCELLED', 'BLOCKED'].includes(status)) return 'danger';
  if (['PENDING', 'UNDER_REVIEW', 'RECORDED', 'DRAFT', 'AWAITING_CONFIRMATION'].includes(status)) return 'warning';
  return 'neutral';
};
