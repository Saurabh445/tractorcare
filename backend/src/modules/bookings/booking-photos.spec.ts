import { AttachmentPurpose, BookingStatus } from '../../generated/prisma/client.js';
import { MAX_CAPTION_LENGTH, MAX_PHOTOS_PER_PURPOSE, MECHANIC_PHOTO_PURPOSES, cleanCaption, customerCanAddPhotos, mechanicPhotoPurposes } from './booking-photos.js';

describe('which pictures a mechanic may add, by booking status', () => {
  const at = (s: BookingStatus) => mechanicPhotoPurposes(s);

  it('allows nothing before the mechanic has reached the tractor, or after the booking is over', () => {
    for (const s of ['REQUESTED', 'UNDER_REVIEW', 'QUOTE_SENT', 'SEARCHING', 'UNASSIGNED', 'ASSIGNED', 'EN_ROUTE', 'COMPLETED', 'CANCELLED'] as const) {
      expect(at(s), s).toEqual([]);
    }
  });

  it('follows the job once the mechanic is there', () => {
    expect(at('ARRIVED')).toEqual(['BEFORE']);
    expect(at('INSPECTING')).toEqual(['BEFORE', 'INSPECTION']);
    expect(at('AWAITING_APPROVAL')).toEqual(['BEFORE', 'INSPECTION', 'PROGRESS']);
    expect(at('IN_PROGRESS')).toEqual(['BEFORE', 'PROGRESS', 'AFTER']);
    expect(at('COMPLETION_PENDING')).toEqual(['AFTER']);
  });

  it('never offers a purpose the mechanic cannot use (the customer-only REQUEST) and covers every status', () => {
    for (const s of Object.values(BookingStatus)) {
      for (const p of at(s)) expect(MECHANIC_PHOTO_PURPOSES).toContain(p);
      expect(at(s)).not.toContain('REQUEST');
    }
  });

  it('puts "after" pictures only once work has started', () => {
    for (const s of Object.values(BookingStatus)) {
      if (at(s).includes('AFTER')) expect(['IN_PROGRESS', 'COMPLETION_PENDING']).toContain(s);
    }
  });
});

describe('the customer\'s pictures', () => {
  it('can be added until the booking is over', () => {
    for (const s of Object.values(BookingStatus)) expect(customerCanAddPhotos(s), s).toBe(s !== 'COMPLETED' && s !== 'CANCELLED');
  });
});

describe('limits and captions', () => {
  it('has a positive cap for every purpose', () => {
    for (const p of Object.values(AttachmentPurpose)) expect(MAX_PHOTOS_PER_PURPOSE[p], p).toBeGreaterThan(0);
  });

  it('trims a caption, treats blank as none and refuses one that is too long or not text', () => {
    expect(cleanCaption('  Left side  ')).toBe('Left side');
    expect(cleanCaption('   ')).toBeNull();
    expect(cleanCaption(undefined)).toBeNull();
    expect(cleanCaption('x'.repeat(MAX_CAPTION_LENGTH))).toHaveLength(MAX_CAPTION_LENGTH);
    expect(() => cleanCaption('x'.repeat(MAX_CAPTION_LENGTH + 1))).toThrow();
    expect(() => cleanCaption(42)).toThrow();
  });
});
