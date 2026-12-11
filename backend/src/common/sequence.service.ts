import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { DbClient } from '../prisma/prisma.service.js';

/**
 * Gap-free counters (`number_sequences`). Always call inside the transaction that uses the number: the row lock taken
 * by the upsert is held until commit, so two transactions can never receive the same number, and a rolled-back
 * transaction gives its number back.
 */
@Injectable()
export class SequenceService {
  async next(db: DbClient, key: string): Promise<number> {
    const rows = await db.$queryRaw<{ last_value: number }[]>`
      INSERT INTO number_sequences (id, key, last_value, created_at, updated_at)
      VALUES (${randomUUID()}::uuid, ${key}, 1, now(), now())
      ON CONFLICT (key) DO UPDATE SET last_value = number_sequences.last_value + 1, updated_at = now()
      RETURNING last_value`;
    return Number(rows[0]!.last_value);
  }
}
