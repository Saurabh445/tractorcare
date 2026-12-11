import { createHmac } from 'node:crypto';

/**
 * The code a customer reads out to the mechanic to confirm the job is finished. It is derived, not random-and-stored,
 * so the customer's app can show it again after a restart while the database only keeps a hash (a stolen database
 * does not reveal live codes). In development mode it is the fixed DEV_OTP_CODE so demos and tests are predictable.
 */
export function deriveCompletionCode(secret: string, jobRecordId: string, issuedAt: Date): string {
  const digest = createHmac('sha256', secret).update(`completion-code:${jobRecordId}:${issuedAt.toISOString()}`).digest();
  return String(digest.readUInt32BE(0) % 1_000_000).padStart(6, '0');
}
