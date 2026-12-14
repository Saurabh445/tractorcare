import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { assertTestDatabase } from './support/test-database.js';

/**
 * Exercises the guarantees that live in the database itself (database/migrations/*_constraints_and_triggers):
 * the rules must hold even if application code has a bug, so each test tries to break one and expects PostgreSQL
 * to refuse. Every test runs inside a transaction that is rolled back, so the test database stays empty.
 */

// SQLSTATE codes
const UNIQUE = '23505';
const FOREIGN_KEY = '23503';
const EXCLUSION = '23P01';
const RESTRICT = '23001'; // raised by our immutability triggers

let db: pg.Client;

beforeAll(async () => {
  assertTestDatabase();
  db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
});
afterAll(async () => {
  await db.end();
});
beforeEach(async () => {
  await db.query('BEGIN');
});
afterEach(async () => {
  await db.query('ROLLBACK');
});

// ---------------------------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------------------------

/** Runs a statement that the database must REJECT; returns the error. A savepoint lets one test probe several rules. */
async function rejected(sql: string, params: unknown[] = []): Promise<pg.DatabaseError> {
  await db.query('SAVEPOINT probe');
  try {
    await db.query(sql, params);
  } catch (error) {
    await db.query('ROLLBACK TO SAVEPOINT probe');
    return error as pg.DatabaseError;
  }
  throw new Error(`Expected the database to reject this statement, but it was accepted:\n${sql}`);
}

type Row = Record<string, unknown>;
const insertSql = (table: string, row: Row) => {
  const cols = Object.keys(row);
  return {
    sql: `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    params: Object.values(row),
  };
};
async function insert(table: string, row: Row): Promise<string> {
  const { sql, params } = insertSql(table, { id: randomUUID(), ...row });
  return (await db.query<{ id: string }>(sql, params)).rows[0]!.id;
}
const insertRejected = (table: string, row: Row) => {
  const { sql, params } = insertSql(table, { id: randomUUID(), ...row });
  return rejected(sql, params);
};
const uniq = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

// Time windows for assignment tests: T(9) = 09:00 UTC on a fixed future day.
const T = (hour: number) => new Date(Date.UTC(2031, 0, 15, hour));

const user = (role = 'CUSTOMER', extra: Row = {}) => insert('users', { role, ...extra });

async function customer() {
  const userId = await user('CUSTOMER');
  return { userId, id: await insert('customers', { user_id: userId, full_name: 'Test Customer' }) };
}
async function mechanic(extra: Row = {}) {
  const userId = await user('MECHANIC');
  const id = await insert('mechanics', { user_id: userId, full_name: 'Test Mechanic', approval_status: 'APPROVED', ...extra });
  return { userId, id };
}
async function booking() {
  const c = await customer();
  const tractorId = await insert('tractors', { customer_id: c.id });
  const id = await insert('bookings', {
    booking_no: uniq('BK'),
    customer_id: c.id,
    tractor_id: tractorId,
    type: 'STANDARD',
    service_address: 'Test village road',
  });
  return { id, customerId: c.id, tractorId };
}
async function assignment(bookingId: string, mechanicId: string, extra: Row = {}) {
  return insert('booking_assignments', {
    booking_id: bookingId,
    mechanic_id: mechanicId,
    expires_at: new Date(Date.now() + 120_000),
    window_start: T(9),
    window_end: T(11),
    ...extra,
  });
}
async function invoice(bookingId: string, extra: Row = {}) {
  return insert('invoices', {
    invoice_no: uniq('INV'),
    booking_id: bookingId,
    customer_snapshot: {},
    tractor_snapshot: {},
    mechanic_snapshot: {},
    issuer_snapshot: {},
    subtotal: 100,
    grand_total: 100,
    ...extra,
  });
}
async function quotation(bookingId: string, extra: Row = {}) {
  return insert('quotations', { booking_id: bookingId, kind: 'STANDARD', thread_id: randomUUID(), ...extra });
}
const quotationItem = (quotationId: string, lineNo = 1) =>
  insert('quotation_items', { quotation_id: quotationId, line_no: lineNo, item_type: 'LABOUR', description: 'Labour', unit_price: 100, line_total: 100 });

/** DRAFT -> SENT with a content hash, the way the application will send a quotation. */
async function sendQuotation(id: string) {
  await db.query(`UPDATE quotations SET status = 'SENT', content_hash = $2 WHERE id = $1`, [id, 'a'.repeat(64)]);
}

// ---------------------------------------------------------------------------------------------------------------
// the hand-written objects exist (Prisma's drift check cannot see them)
// ---------------------------------------------------------------------------------------------------------------
describe('migration inventory', () => {
  const one = async (sql: string) => Number((await db.query<{ n: string }>(sql)).rows[0]!.n);

  it('has every hand-written object (update these numbers when a migration adds or removes one)', async () => {
    expect(await one(`select count(*) n from pg_trigger where not tgisinternal`)).toBe(20);
    expect(
      await one(`select count(*) n from pg_constraint c join pg_namespace s on s.oid = c.connamespace where s.nspname = 'public' and c.contype = 'c'`),
    ).toBe(82); // +1 on 2026-12-14: reviews_tags_check. 78 before 2026-12-13 (the old figure 79 was one too many) +3: tractor_hour_readings hours / correction / void checks; +16 for Tractor Intelligence (verified-needs-note x3, tier x2, numbers/range/shape x9, enum-like x2); +2: device_tokens_platform_check and device_tokens_token_length_check (earlier +2: tractor_specs_source_url_shape and tractor_specs_verified_needs_source)
    expect(
      await one(`select count(*) n from pg_constraint c join pg_namespace s on s.oid = c.connamespace where s.nspname = 'public' and c.contype = 'x'`),
    ).toBe(1);
    expect(
      await one(
        `select count(*) n from pg_index i join pg_class t on t.oid = i.indrelid join pg_namespace s on s.oid = t.relnamespace
         where s.nspname = 'public' and i.indisunique and i.indpred is not null`,
      ),
    ).toBe(10); // +1: saved_addresses_one_selected_key
    expect(await one(`select count(*) n from pg_indexes where schemaname = 'public' and indexdef like '%gin_trgm_ops%'`)).toBe(4);
  });

  it('has the extensions the constraints depend on', async () => {
    const { rows } = await db.query<{ extname: string }>(`select extname from pg_extension where extname in ('btree_gist', 'pg_trgm')`);
    expect(rows.map((r) => r.extname).sort()).toEqual(['btree_gist', 'pg_trgm']);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// the tractor catalogue (variants, specifications, spare-part fitments)
// ---------------------------------------------------------------------------------------------------------------
describe('tractor catalogue rules', () => {
  async function model() {
    const brand = await insert('tractor_brands', { name: uniq('Brand') });
    return insert('tractor_models', { brand_id: brand, name: uniq('Model') });
  }
  const part = () => insert('spare_parts', { name: uniq('Part') });

  it('a purchase year must be a plausible year', async () => {
    const c = await customer();
    expect((await insertRejected('tractors', { customer_id: c.id, purchase_year: 1900 })).constraint).toBe('tractors_purchase_year_check');
    expect((await insertRejected('tractors', { customer_id: c.id, purchase_year: 2101 })).constraint).toBe('tractors_purchase_year_check');
    await insert('tractors', { customer_id: c.id, purchase_year: 2021 });
    await insert('tractors', { customer_id: c.id }); // not knowing it is fine
  });

  it('a variant belongs to one model, is unique by name within it, and cannot end before it began', async () => {
    const m = await model();
    await insert('tractor_variants', { model_id: m, name: '2WD', year_from: 2022 });
    expect((await insertRejected('tractor_variants', { model_id: m, name: '2WD' })).code).toBe(UNIQUE);
    expect((await insertRejected('tractor_variants', { model_id: m, name: 'Old', year_from: 2024, year_to: 2020 })).constraint).toBe('tractor_variants_years_check');
    await insert('tractor_variants', { model_id: await model(), name: '2WD' }); // same name under another model is fine
  });

  it('a specification is one per variant, never verified without a verification time and a source link, and never has impossible numbers', async () => {
    const variant = await insert('tractor_variants', { model_id: await model(), name: 'Standard' });
    await insert('tractor_specs', { variant_id: variant, engine_hp: 45 });
    expect((await insertRejected('tractor_specs', { variant_id: variant })).code).toBe(UNIQUE);

    const other = await insert('tractor_variants', { model_id: await model(), name: 'Standard' });
    const link = 'https://example.org/spec';
    expect((await insertRejected('tractor_specs', { variant_id: other, is_verified: true, source_url: link })).constraint).toBe('tractor_specs_verified_check');
    // verified needs a link too (the constraint is NOT VALID, so existing rows are not re-checked, but every new row is)
    expect((await insertRejected('tractor_specs', { variant_id: other, is_verified: true, verified_at: new Date() })).constraint).toBe('tractor_specs_verified_needs_source');
    for (const bad of ['http://example.org/spec', 'example.org', 'https://has space.example.org', 'ftp://example.org/x']) {
      expect((await insertRejected('tractor_specs', { variant_id: other, source_url: bad })).constraint, bad).toBe('tractor_specs_source_url_shape');
    }
    await insert('tractor_specs', { variant_id: other, is_verified: true, verified_at: new Date(), source_url: link });

    for (const bad of [{ cylinders: 0 }, { cylinders: 13 }, { engine_hp: 0 }, { displacement_cc: -5 }, { lift_capacity_kg: 0 }, { battery_voltage: 0 }, { weight_kg: -1 }]) {
      const v = await insert('tractor_variants', { model_id: await model(), name: 'Standard' });
      expect((await insertRejected('tractor_specs', { variant_id: v, ...bad })).constraint, JSON.stringify(bad)).toBe('tractor_specs_ranges_check');
    }
  });

  it('a spare part fits either a whole model or one variant, never both, never neither, and is not linked twice', async () => {
    const m = await model();
    const variant = await insert('tractor_variants', { model_id: m, name: 'Standard' });
    const p = await part();
    expect((await insertRejected('spare_part_fitments', { spare_part_id: p })).constraint).toBe('spare_part_fitments_target_check');
    expect((await insertRejected('spare_part_fitments', { spare_part_id: p, tractor_model_id: m, tractor_variant_id: variant })).constraint).toBe('spare_part_fitments_target_check');

    await insert('spare_part_fitments', { spare_part_id: p, tractor_model_id: m });
    expect((await insertRejected('spare_part_fitments', { spare_part_id: p, tractor_model_id: m })).constraint).toBe('spare_part_fitments_model_key');
    await insert('spare_part_fitments', { spare_part_id: p, tractor_variant_id: variant });
    expect((await insertRejected('spare_part_fitments', { spare_part_id: p, tractor_variant_id: variant })).constraint).toBe('spare_part_fitments_variant_key');
  });

  it('removing a variant or a model removes its specification and part links with it, but a tractor keeps its record', async () => {
    const m = await model();
    const variant = await insert('tractor_variants', { model_id: m, name: 'Standard' });
    const spec = await insert('tractor_specs', { variant_id: variant });
    const p = await part();
    const fit = await insert('spare_part_fitments', { spare_part_id: p, tractor_variant_id: variant });
    const c = await customer();
    const tractor = await insert('tractors', { customer_id: c.id, tractor_model_id: m, tractor_variant_id: variant });

    // A tractor still points at the variant, so the variant cannot go (RESTRICT): nothing is orphaned silently.
    expect((await rejected('DELETE FROM tractor_variants WHERE id = $1', [variant])).code).toBe(FOREIGN_KEY);
    await db.query('UPDATE tractors SET tractor_variant_id = NULL WHERE id = $1', [tractor]);
    await db.query('DELETE FROM tractor_variants WHERE id = $1', [variant]);
    expect((await db.query('SELECT 1 FROM tractor_specs WHERE id = $1', [spec])).rowCount).toBe(0);
    expect((await db.query('SELECT 1 FROM spare_part_fitments WHERE id = $1', [fit])).rowCount).toBe(0);
    expect((await db.query('SELECT 1 FROM tractors WHERE id = $1', [tractor])).rowCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// uniqueness that only applies to live rows
// ---------------------------------------------------------------------------------------------------------------
describe('partial unique indexes', () => {
  it('a person has at most one selected saved place, and any number of others', async () => {
    const c = await customer();
    const place = (selected: boolean) => ({ user_id: c.userId, label: 'HOME', address_line: 'Ward 4', lat: 27.6, lng: 75.1, is_selected: selected });
    await insert('saved_addresses', place(true));
    await insert('saved_addresses', place(false));
    await insert('saved_addresses', place(false));
    const err = await insertRejected('saved_addresses', place(true));
    expect(err.code).toBe(UNIQUE);
    expect(err.constraint).toBe('saved_addresses_one_selected_key');
    // Someone else's selection is independent.
    const other = await customer();
    await insert('saved_addresses', { ...place(true), user_id: other.userId });
  });

  it('a phone number can belong to only one live user, but a deleted user releases it', async () => {
    const first = await user('CUSTOMER', { phone: '+919999900001' });
    const err = await insertRejected('users', { role: 'CUSTOMER', phone: '+919999900001' });
    expect(err.code).toBe(UNIQUE);
    expect(err.constraint).toBe('users_phone_live_key');

    await db.query(`UPDATE users SET deleted_at = now() WHERE id = $1`, [first]);
    await expect(user('CUSTOMER', { phone: '+919999900001' })).resolves.toBeTruthy();
  });

  it('email uniqueness ignores case', async () => {
    await user('CUSTOMER', { email: 'Farmer@Example.com' });
    const err = await insertRejected('users', { role: 'CUSTOMER', email: 'farmer@example.COM' });
    expect(err.code).toBe(UNIQUE);
    expect(err.constraint).toBe('users_email_live_key');
  });

  it('a registration number identifies one live tractor', async () => {
    const c = await customer();
    await insert('tractors', { customer_id: c.id, registration_number: 'MH12AB1234' });
    const err = await insertRejected('tractors', { customer_id: c.id, registration_number: 'MH12AB1234' });
    expect(err.constraint).toBe('tractors_registration_live_key');
  });

  it('a booking can have only one ISSUED invoice; voiding it allows a replacement', async () => {
    const b = await booking();
    const first = await invoice(b.id);
    const err = await insertRejected('invoices', {
      invoice_no: uniq('INV'), booking_id: b.id, customer_snapshot: {}, tractor_snapshot: {}, mechanic_snapshot: {}, issuer_snapshot: {}, subtotal: 1, grand_total: 1,
    });
    expect(err.constraint).toBe('invoices_one_issued_per_booking_key');

    await db.query(`UPDATE invoices SET status = 'VOID', voided_at = now(), void_reason = 'issued in error' WHERE id = $1`, [first]);
    await expect(invoice(b.id)).resolves.toBeTruthy();
  });

  it('dispatch: only one mechanic can win a booking, and a mechanic holds one live offer per booking', async () => {
    const b = await booking();
    const m1 = await mechanic();
    const m2 = await mechanic();
    await assignment(b.id, m1.id, { status: 'ACCEPTED' });

    const second = await insertRejected('booking_assignments', {
      booking_id: b.id, mechanic_id: m2.id, status: 'ACCEPTED', expires_at: new Date(Date.now() + 120_000), window_start: T(14), window_end: T(16),
    });
    expect(second.constraint).toBe('booking_assignments_one_accepted_key');

    const b2 = await booking();
    await assignment(b2.id, m1.id, { status: 'OFFERED', window_start: T(18), window_end: T(19) });
    const duplicateOffer = await insertRejected('booking_assignments', {
      booking_id: b2.id, mechanic_id: m1.id, status: 'OFFERED', expires_at: new Date(Date.now() + 120_000), window_start: T(18), window_end: T(19),
    });
    expect(duplicateOffer.constraint).toBe('booking_assignments_one_live_offer_key');
  });

  it('a rejected offer does not block offering the same booking to the same mechanic again', async () => {
    const b = await booking();
    const m = await mechanic();
    await assignment(b.id, m.id, { status: 'REJECTED' });
    await expect(assignment(b.id, m.id, { status: 'OFFERED' })).resolves.toBeTruthy();
  });

  it('an "all brands" skill cannot be recorded twice for the same mechanic and category', async () => {
    const m = await mechanic();
    const category = await insert('service_categories', { name: uniq('Category') });
    await insert('mechanic_skills', { mechanic_id: m.id, service_category_id: category });
    const err = await insertRejected('mechanic_skills', { mechanic_id: m.id, service_category_id: category });
    expect(err.constraint).toBe('mechanic_skills_any_brand_key');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// double-booking
// ---------------------------------------------------------------------------------------------------------------
describe('double-booking guard (exclusion constraint)', () => {
  it('refuses two ACCEPTED jobs for one mechanic whose time windows overlap', async () => {
    const m = await mechanic();
    await assignment((await booking()).id, m.id, { status: 'ACCEPTED', window_start: T(9), window_end: T(11) });

    const other = await booking();
    const err = await insertRejected('booking_assignments', {
      booking_id: other.id, mechanic_id: m.id, status: 'ACCEPTED', expires_at: new Date(Date.now() + 120_000), window_start: T(10), window_end: T(12),
    });
    expect(err.code).toBe(EXCLUSION);
    expect(err.constraint).toBe('booking_assignments_no_overlapping_accepted');
  });

  it('allows back-to-back jobs (the end of one is the start of the next)', async () => {
    const m = await mechanic();
    await assignment((await booking()).id, m.id, { status: 'ACCEPTED', window_start: T(9), window_end: T(11) });
    await expect(assignment((await booking()).id, m.id, { status: 'ACCEPTED', window_start: T(11), window_end: T(13) })).resolves.toBeTruthy();
  });

  it('allows the same window for different mechanics', async () => {
    const a = await mechanic();
    const b = await mechanic();
    await assignment((await booking()).id, a.id, { status: 'ACCEPTED' });
    await expect(assignment((await booking()).id, b.id, { status: 'ACCEPTED' })).resolves.toBeTruthy();
  });

  it('only ACCEPTED jobs block: an overlapping pending offer is fine', async () => {
    const m = await mechanic();
    await assignment((await booking()).id, m.id, { status: 'ACCEPTED' });
    await expect(assignment((await booking()).id, m.id, { status: 'OFFERED' })).resolves.toBeTruthy();
  });

  it('rejects an empty or inverted time window', async () => {
    const m = await mechanic();
    const err = await insertRejected('booking_assignments', {
      booking_id: (await booking()).id, mechanic_id: m.id, expires_at: new Date(Date.now() + 120_000), window_start: T(11), window_end: T(9),
    });
    expect(err.constraint).toBe('booking_assignments_window_check');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// payments: simulated money can never pass as real
// ---------------------------------------------------------------------------------------------------------------
describe('payments', () => {
  async function paymentBase() {
    const b = await booking();
    return { booking_id: b.id, invoice_id: await invoice(b.id) };
  }

  it('accepts a cash payment and a clearly-flagged simulated online payment', async () => {
    const base = await paymentBase();
    await expect(insert('payments', { ...base, method: 'CASH', provider: 'CASH', amount: 100 })).resolves.toBeTruthy();
    await expect(insert('payments', { ...base, method: 'ONLINE', provider: 'SIMULATED', is_simulated: true, amount: 100 })).resolves.toBeTruthy();
  });

  it('refuses a SIMULATED payment that is not flagged is_simulated (and the reverse)', async () => {
    const base = await paymentBase();
    const unflagged = await insertRejected('payments', { ...base, method: 'ONLINE', provider: 'SIMULATED', is_simulated: false, amount: 100 });
    expect(unflagged.constraint).toBe('payments_simulated_flag_check');

    const falselyFlagged = await insertRejected('payments', { ...base, method: 'CASH', provider: 'CASH', is_simulated: true, amount: 100 });
    expect(falselyFlagged.constraint).toBe('payments_simulated_flag_check');
  });

  it('refuses a method/provider mismatch (cash must be CASH, online must not be CASH)', async () => {
    const base = await paymentBase();
    expect((await insertRejected('payments', { ...base, method: 'ONLINE', provider: 'CASH', amount: 100 })).constraint).toBe('payments_method_provider_check');
    expect((await insertRejected('payments', { ...base, method: 'CASH', provider: 'SIMULATED', is_simulated: true, amount: 100 })).constraint).toBe(
      'payments_method_provider_check',
    );
  });

  it('refuses zero or negative amounts', async () => {
    const base = await paymentBase();
    expect((await insertRejected('payments', { ...base, method: 'CASH', provider: 'CASH', amount: 0 })).constraint).toBe('payments_amounts_check');
    expect((await insertRejected('payments', { ...base, method: 'CASH', provider: 'CASH', amount: -5 })).constraint).toBe('payments_amounts_check');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// invoices
// ---------------------------------------------------------------------------------------------------------------
describe('invoices are immutable once issued', () => {
  it('refuses any change to an issued invoice', async () => {
    const id = await invoice((await booking()).id);
    for (const change of [`grand_total = 1`, `subtotal = 1`, `invoice_no = 'X'`, `customer_snapshot = '{"a":1}'`]) {
      const err = await rejected(`UPDATE invoices SET ${change} WHERE id = $1`, [id]);
      expect(err.code, change).toBe(RESTRICT);
    }
  });

  it('allows exactly one transition, ISSUED -> VOID, and only with the void details', async () => {
    const id = await invoice((await booking()).id);

    const noDetails = await rejected(`UPDATE invoices SET status = 'VOID' WHERE id = $1`, [id]);
    expect(noDetails.constraint).toBe('invoices_void_check');

    const alsoEditing = await rejected(
      `UPDATE invoices SET status = 'VOID', voided_at = now(), void_reason = 'x', grand_total = 1 WHERE id = $1`,
      [id],
    );
    expect(alsoEditing.code).toBe(RESTRICT);

    await db.query(`UPDATE invoices SET status = 'VOID', voided_at = now(), void_reason = 'issued in error' WHERE id = $1`, [id]);
  });

  it('a voided invoice can never be changed or revived', async () => {
    const id = await invoice((await booking()).id);
    await db.query(`UPDATE invoices SET status = 'VOID', voided_at = now(), void_reason = 'issued in error' WHERE id = $1`, [id]);

    expect((await rejected(`UPDATE invoices SET status = 'ISSUED' WHERE id = $1`, [id])).code).toBe(RESTRICT);
    expect((await rejected(`UPDATE invoices SET void_reason = 'changed my mind' WHERE id = $1`, [id])).code).toBe(RESTRICT);
  });

  it('invoice lines are append-only', async () => {
    const id = await invoice((await booking()).id);
    const line = await insert('invoice_items', { invoice_id: id, line_no: 1, item_type: 'LABOUR', description: 'Labour', quantity: 1, unit_price: 100, line_total: 100 });

    expect((await rejected(`UPDATE invoice_items SET line_total = 1 WHERE id = $1`, [line])).code).toBe(RESTRICT);
    expect((await rejected(`DELETE FROM invoice_items WHERE id = $1`, [line])).code).toBe(RESTRICT);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// quotations
// ---------------------------------------------------------------------------------------------------------------
describe('quotations are frozen once sent', () => {
  it('a DRAFT can be edited freely: its items and the quotation itself', async () => {
    const b = await booking();
    const q = await quotation(b.id);
    const item = await quotationItem(q);
    await db.query(`UPDATE quotation_items SET unit_price = 200, line_total = 200 WHERE id = $1`, [item]);
    await db.query(`UPDATE quotations SET subtotal = 200, grand_total = 200 WHERE id = $1`, [q]);
    await db.query(`DELETE FROM quotation_items WHERE id = $1`, [item]);
    await db.query(`DELETE FROM quotations WHERE id = $1`, [q]);
  });

  it('cannot be sent without a content hash', async () => {
    const q = await quotation((await booking()).id);
    const err = await rejected(`UPDATE quotations SET status = 'SENT' WHERE id = $1`, [q]);
    expect(err.constraint).toBe('quotations_hash_when_sent_check');
  });

  it('once SENT its content and items cannot change, and it cannot be deleted', async () => {
    const q = await quotation((await booking()).id);
    const item = await quotationItem(q);
    await sendQuotation(q);

    expect((await rejected(`UPDATE quotations SET grand_total = 1 WHERE id = $1`, [q])).code).toBe(RESTRICT);
    expect((await rejected(`UPDATE quotations SET content_hash = $2 WHERE id = $1`, [q, 'b'.repeat(64)])).code).toBe(RESTRICT);
    expect((await rejected(`DELETE FROM quotations WHERE id = $1`, [q])).code).toBe(RESTRICT);

    expect((await rejected(`UPDATE quotation_items SET unit_price = 1 WHERE id = $1`, [item])).code).toBe(RESTRICT);
    expect((await rejected(`DELETE FROM quotation_items WHERE id = $1`, [item])).code).toBe(RESTRICT);
    expect((await insertRejected('quotation_items', { quotation_id: q, line_no: 2, item_type: 'PART', description: 'Sneaky', unit_price: 1, line_total: 1 })).code).toBe(RESTRICT);
  });

  it('records the customer decision on a sent quotation, which needs decided_at', async () => {
    const q = await quotation((await booking()).id);
    await sendQuotation(q);

    const noTimestamp = await rejected(`UPDATE quotations SET status = 'APPROVED' WHERE id = $1`, [q]);
    expect(noTimestamp.constraint).toBe('quotations_decision_check');

    await db.query(`UPDATE quotations SET status = 'APPROVED', decided_at = now() WHERE id = $1`, [q]);
  });

  it('an APPROVED quotation never changes status again, not even to SUPERSEDED', async () => {
    const q = await quotation((await booking()).id);
    await sendQuotation(q);
    await db.query(`UPDATE quotations SET status = 'APPROVED', decided_at = now() WHERE id = $1`, [q]);

    for (const status of ['SENT', 'DRAFT', 'REJECTED', 'EXPIRED', 'SUPERSEDED']) {
      const err = await rejected(`UPDATE quotations SET status = $2 WHERE id = $1`, [q, status]);
      expect(err.code, status).toBe(RESTRICT);
    }
  });

  it('a REJECTED quotation can only be superseded by a newer revision', async () => {
    const q = await quotation((await booking()).id);
    await sendQuotation(q);
    await db.query(`UPDATE quotations SET status = 'REJECTED', decided_at = now() WHERE id = $1`, [q]);

    expect((await rejected(`UPDATE quotations SET status = 'APPROVED' WHERE id = $1`, [q])).code).toBe(RESTRICT);
    await db.query(`UPDATE quotations SET status = 'SUPERSEDED' WHERE id = $1`, [q]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// append-only audit and money history
// ---------------------------------------------------------------------------------------------------------------
describe('append-only tables', () => {
  it('audit_logs: rows can be added, never changed, deleted or truncated', async () => {
    const id = await insert('audit_logs', { actor_role: 'ADMIN', action: 'settings.update', entity_type: 'platform_setting', entity_id: 'brand.name' });

    expect((await rejected(`UPDATE audit_logs SET action = 'x' WHERE id = $1`, [id])).code).toBe(RESTRICT);
    expect((await rejected(`DELETE FROM audit_logs WHERE id = $1`, [id])).code).toBe(RESTRICT);
    expect((await rejected(`TRUNCATE audit_logs`)).code).toBe(RESTRICT);
  });

  it('job_status_history: the status trail cannot be rewritten', async () => {
    const b = await booking();
    const id = await insert('job_status_history', { booking_id: b.id, to_status: 'REQUESTED', actor_role: 'SYSTEM' });

    expect((await rejected(`UPDATE job_status_history SET to_status = 'COMPLETED' WHERE id = $1`, [id])).code).toBe(RESTRICT);
    expect((await rejected(`DELETE FROM job_status_history WHERE id = $1`, [id])).code).toBe(RESTRICT);
    expect((await rejected(`TRUNCATE job_status_history`)).code).toBe(RESTRICT);
  });

  it('commissions: the snapshot taken at completion cannot be edited or removed', async () => {
    const b = await booking();
    const m = await mechanic();
    const rule = await insert('commission_rules', { scope: 'GLOBAL', percent: 15, applies_to: 'ALL', effective_from: new Date() });
    const id = await insert('commissions', {
      booking_id: b.id, mechanic_id: m.id, rule_id: rule, base_amount: 100, rate: 15, commission_amount: 15, mechanic_payable: 85,
    });

    expect((await rejected(`UPDATE commissions SET commission_amount = 0 WHERE id = $1`, [id])).code).toBe(RESTRICT);
    expect((await rejected(`DELETE FROM commissions WHERE id = $1`, [id])).code).toBe(RESTRICT);

    // ledger_entries references commissions, so a bare TRUNCATE is stopped by PostgreSQL's own foreign-key rule
    // (feature_not_supported) before our trigger runs. The trigger is what stops the two ways around that rule.
    expect(['0A000', RESTRICT]).toContain((await rejected(`TRUNCATE commissions`)).code);
    expect((await rejected(`TRUNCATE commissions, ledger_entries`)).code).toBe(RESTRICT);
    expect((await rejected(`TRUNCATE commissions CASCADE`)).code).toBe(RESTRICT);
  });
});

describe('ledger', () => {
  const entry = (mechanicId: string, entry_type: string, amount: number) => insert('ledger_entries', { mechanic_id: mechanicId, entry_type, amount });
  const settlement = (mechanicId: string) =>
    insert('settlements', { mechanic_id: mechanicId, period_start: T(0), period_end: new Date(T(0).getTime() + 7 * 86_400_000), payable_total: 100, receivable_total: 0, net_amount: 100 });

  it('enforces the sign convention: online earnings are owed to the mechanic, cash collected is owed by them', async () => {
    const m = await mechanic();
    expect((await insertRejected('ledger_entries', { mechanic_id: m.id, entry_type: 'ONLINE_PAYABLE', amount: -10 })).constraint).toBe('ledger_entries_sign_check');
    expect((await insertRejected('ledger_entries', { mechanic_id: m.id, entry_type: 'CASH_RECEIVABLE', amount: 10 })).constraint).toBe('ledger_entries_sign_check');
    await entry(m.id, 'ONLINE_PAYABLE', 85);
    await entry(m.id, 'CASH_RECEIVABLE', -15);
  });

  it('entries cannot be edited or deleted; mistakes are corrected with a reversing entry', async () => {
    const m = await mechanic();
    const id = await entry(m.id, 'ONLINE_PAYABLE', 85);

    expect((await rejected(`UPDATE ledger_entries SET amount = 1 WHERE id = $1`, [id])).code).toBe(RESTRICT);
    expect((await rejected(`DELETE FROM ledger_entries WHERE id = $1`, [id])).code).toBe(RESTRICT);
    expect((await rejected(`TRUNCATE ledger_entries`)).code).toBe(RESTRICT);
  });

  it('the only permitted change is stamping the settlement, once', async () => {
    const m = await mechanic();
    const id = await entry(m.id, 'ONLINE_PAYABLE', 85);
    const first = await settlement(m.id);
    const second = await settlement(m.id);

    await db.query(`UPDATE ledger_entries SET settlement_id = $2 WHERE id = $1`, [id, first]);
    expect((await rejected(`UPDATE ledger_entries SET settlement_id = $2 WHERE id = $1`, [id, second])).code).toBe(RESTRICT);
    expect((await rejected(`UPDATE ledger_entries SET settlement_id = NULL WHERE id = $1`, [id])).code).toBe(RESTRICT);
  });

  it('stamping a settlement cannot be combined with changing the amount', async () => {
    const m = await mechanic();
    const id = await entry(m.id, 'ONLINE_PAYABLE', 85);
    const s = await settlement(m.id);
    expect((await rejected(`UPDATE ledger_entries SET settlement_id = $2, amount = 1 WHERE id = $1`, [id, s])).code).toBe(RESTRICT);
  });

  it('a settlement period must have positive length and non-negative totals', async () => {
    const m = await mechanic();
    expect((await insertRejected('settlements', { mechanic_id: m.id, period_start: T(5), period_end: T(5), payable_total: 0, receivable_total: 0, net_amount: 0 })).constraint).toBe('settlements_period_check');
    expect((await insertRejected('settlements', { mechanic_id: m.id, period_start: T(5), period_end: T(6), payable_total: -1, receivable_total: 0, net_amount: 0 })).constraint).toBe('settlements_totals_check');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// records that are never deleted
// ---------------------------------------------------------------------------------------------------------------
describe('records that are retained (DELETE is refused)', () => {
  it('bookings, job records, parts used, invoices, payments, refunds, settlements and reviews', async () => {
    const b = await booking();
    const m = await mechanic();
    const jobRecord = await insert('job_records', { booking_id: b.id, mechanic_id: m.id });
    const part = await insert('parts_usage', {
      job_record_id: jobRecord, name_snapshot: 'Oil filter', quantity: 1, unit_price: 250, source: 'MECHANIC_SOURCED', added_by_id: m.userId,
    });
    const inv = await invoice(b.id);
    const payment = await insert('payments', { invoice_id: inv, booking_id: b.id, method: 'CASH', provider: 'CASH', amount: 100 });
    const refund = await insert('refunds', { payment_id: payment, amount: 10, reason: 'Goodwill', requested_by_id: m.userId });
    const settlement = await insert('settlements', { mechanic_id: m.id, period_start: T(0), period_end: T(24), payable_total: 0, receivable_total: 0, net_amount: 0 });
    const review = await insert('reviews', { booking_id: b.id, customer_id: b.customerId, mechanic_id: m.id, rating: 5 });

    const targets: [string, string][] = [
      ['reviews', review], ['settlements', settlement], ['refunds', refund], ['payments', payment],
      ['invoices', inv], ['parts_usage', part], ['job_records', jobRecord], ['bookings', b.id],
    ];
    for (const [table, id] of targets) {
      const err = await rejected(`DELETE FROM ${table} WHERE id = $1`, [id]);
      expect(err.code, table).toBe(RESTRICT);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
// CHECK constraints
// ---------------------------------------------------------------------------------------------------------------
describe('check constraints', () => {
  it('a push token belongs to one phone, on a known platform, and looks like a real token', async () => {
    const userId = await user('CUSTOMER');
    const token = `db-token-${randomUUID()}-${'x'.repeat(20)}`;
    expect((await insertRejected('device_tokens', { user_id: userId, platform: 'SYMBIAN', token })).constraint).toBe('device_tokens_platform_check');
    expect((await insertRejected('device_tokens', { user_id: userId, platform: 'ANDROID', token: 'short' })).constraint).toBe('device_tokens_token_length_check');
    await insert('device_tokens', { user_id: userId, platform: 'ANDROID', token });
    expect((await insertRejected('device_tokens', { user_id: await user('CUSTOMER'), platform: 'IOS', token })).constraint).toBe('device_tokens_token_key');
    // a token is disposable with its person, unlike the records that must outlive them
    expect((await db.query(`DELETE FROM users WHERE id = $1 RETURNING id`, [userId]).catch((e: unknown) => e)) instanceof Error).toBe(false);
  });

  it('a mechanic can be available only when approved', async () => {
    const userId = await user('MECHANIC');
    const err = await insertRejected('mechanics', { user_id: userId, full_name: 'Pending Person', approval_status: 'PENDING', is_available: true });
    expect(err.constraint).toBe('mechanics_available_requires_approval_check');

    const approved = await user('MECHANIC');
    await insert('mechanics', { user_id: approved, full_name: 'Approved Person', approval_status: 'APPROVED', is_available: true });
  });

  it('parts cannot be APPROVED or INSTALLED without a recorded billing basis', async () => {
    const b = await booking();
    const m = await mechanic();
    const jobRecord = await insert('job_records', { booking_id: b.id, mechanic_id: m.id });
    const base = { job_record_id: jobRecord, name_snapshot: 'Clutch plate', quantity: 1, unit_price: 1800, source: 'MECHANIC_SOURCED', added_by_id: m.userId };

    for (const status of ['APPROVED', 'INSTALLED']) {
      expect((await insertRejected('parts_usage', { ...base, status })).constraint, status).toBe('parts_usage_approval_basis_check');
    }
    await insert('parts_usage', { ...base, status: 'PROPOSED' });
    await insert('parts_usage', { ...base, status: 'APPROVED', approval_basis: 'QUOTATION' });
  });

  it('an attachment belongs to exactly one thing', async () => {
    const b = await booking();
    const file = () => insert('files', { storage_key: uniq('k'), original_name: 'photo.jpg', mime_type: 'image/jpeg', size_bytes: 10, sha256: 'a'.repeat(64), sensitivity: 'PRIVATE' });

    expect((await insertRejected('attachments', { file_id: await file(), kind: 'PHOTO' })).constraint).toBe('attachments_single_owner_check');

    const q = await quotation(b.id);
    expect(
      (await insertRejected('attachments', { file_id: await file(), kind: 'PHOTO', booking_id: b.id, quotation_id: q })).constraint,
    ).toBe('attachments_single_owner_check');

    await insert('attachments', { file_id: await file(), kind: 'PHOTO', booking_id: b.id });
  });

  it('review ratings are 1 to 5', async () => {
    const b = await booking();
    const m = await mechanic();
    for (const rating of [0, 6]) {
      const err = await insertRejected('reviews', { booking_id: b.id, customer_id: b.customerId, mechanic_id: m.id, rating });
      expect(err.constraint, String(rating)).toBe('reviews_rating_check');
    }
  });

  it('a commission rule must match its scope, and a percentage is 0 to 100', async () => {
    const category = await insert('service_categories', { name: uniq('Category') });
    const m = await mechanic();
    const now = new Date();

    expect((await insertRejected('commission_rules', { scope: 'GLOBAL', service_category_id: category, percent: 10, applies_to: 'ALL', effective_from: now })).constraint).toBe('commission_rules_scope_check');
    expect((await insertRejected('commission_rules', { scope: 'CATEGORY', percent: 10, applies_to: 'ALL', effective_from: now })).constraint).toBe('commission_rules_scope_check');
    expect((await insertRejected('commission_rules', { scope: 'MECHANIC', service_category_id: category, mechanic_id: m.id, percent: 10, applies_to: 'ALL', effective_from: now })).constraint).toBe('commission_rules_scope_check');
    expect((await insertRejected('commission_rules', { scope: 'GLOBAL', percent: 101, applies_to: 'ALL', effective_from: now })).constraint).toBe('commission_rules_percent_check');

    await insert('commission_rules', { scope: 'GLOBAL', percent: 0, applies_to: 'ALL', effective_from: now });
    await insert('commission_rules', { scope: 'CATEGORY', service_category_id: category, percent: 100, applies_to: 'PARTS', effective_from: now });
    await insert('commission_rules', { scope: 'MECHANIC', mechanic_id: m.id, percent: 12.5, applies_to: 'ALL', effective_from: now });
  });

  it('money cannot be negative on quotations, invoices and prices', async () => {
    const b = await booking();
    const q = await quotation(b.id);
    expect((await rejected(`UPDATE quotations SET grand_total = -1 WHERE id = $1`, [q])).constraint).toBe('quotations_amounts_check');
    expect((await insertRejected('quotation_items', { quotation_id: q, line_no: 1, item_type: 'PART', description: 'x', unit_price: -1, line_total: 0 })).constraint).toBe('quotation_items_amounts_check');
    expect((await insertRejected('quotation_items', { quotation_id: q, line_no: 2, item_type: 'PART', description: 'x', quantity: 0, unit_price: 1, line_total: 0 })).constraint).toBe('quotation_items_quantity_check');
    expect((await insertRejected('invoices', { invoice_no: uniq('INV'), booking_id: b.id, customer_snapshot: {}, tractor_snapshot: {}, mechanic_snapshot: {}, issuer_snapshot: {}, subtotal: -1, grand_total: 0 })).constraint).toBe('invoices_amounts_check');
  });

  it('sequence counters cannot go negative', async () => {
    expect((await insertRejected('number_sequences', { key: uniq('SEQ'), last_value: -1 })).constraint).toBe('number_sequences_value_check');
  });

  it('a booking cannot end before it starts', async () => {
    const c = await customer();
    const tractorId = await insert('tractors', { customer_id: c.id });
    const err = await insertRejected('bookings', {
      booking_no: uniq('BK'), customer_id: c.id, tractor_id: tractorId, type: 'STANDARD', service_address: 'x', scheduled_start: T(12), scheduled_end: T(9),
    });
    expect(err.constraint).toBe('bookings_schedule_check');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// referential integrity
// ---------------------------------------------------------------------------------------------------------------
describe('foreign keys', () => {
  it('a booking must reference a real customer and tractor', async () => {
    const err = await insertRejected('bookings', {
      booking_no: uniq('BK'), customer_id: randomUUID(), tractor_id: randomUUID(), type: 'STANDARD', service_address: 'x',
    });
    expect(err.code).toBe(FOREIGN_KEY);
  });

  it('a user who owns bookings cannot be removed out from under them', async () => {
    const b = await booking();
    const owner = (await db.query<{ user_id: string }>(`select user_id from customers where id = $1`, [b.customerId])).rows[0]!.user_id;
    expect((await rejected(`DELETE FROM users WHERE id = $1`, [owner])).code).toBe(FOREIGN_KEY);
  });
});
