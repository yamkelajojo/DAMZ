/**
 * Device identity persistence.
 *
 * The private key stays in platform secure storage (see
 * `@damz/core`'s `loadOrCreateDeviceIdentity`); the database keeps only the
 * DID, public key and (for the Runner) the onion address the relay addresses
 * inboxes by.
 */

import { Q, type Database } from '@nozbe/watermelondb';
import { Identity, TABLES } from './models';

export interface DeviceIdentityFields {
  did: string;
  publicKey: string;
  onionAddress?: string;
}

/**
 * Insert or refresh this device's single `identity` row.
 *
 * Uses the DID as the row id so concurrent callers converge on one row, and
 * updates through `record.update()` so WatermelonDB's invariants hold.
 */
export async function upsertDeviceIdentity(
  database: Database,
  fields: DeviceIdentityFields,
): Promise<void> {
  const collection = database.get<Identity>(TABLES.IDENTITY);
  const existing = await collection.query(Q.where('did', fields.did)).fetch();
  const record = existing[0];

  await database.write(async () => {
    if (record) {
      await record.update((row) => {
        row.publicKey = fields.publicKey;
        if (fields.onionAddress !== undefined) row.onionAddress = fields.onionAddress;
        row.updatedAt = new Date();
      });
      return;
    }

    await collection.create((row) => {
      row._raw.id = fields.did;
      row.did = fields.did;
      row.publicKey = fields.publicKey;
      row.onionAddress = fields.onionAddress;
      row.createdAt = new Date();
      row.updatedAt = new Date();
    });
  });
}
