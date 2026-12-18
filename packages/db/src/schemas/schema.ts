/**
 * WatermelonDB Schema — DAMZ Database
 *
 * Matches DB_LAYOUT_AND_ARCH.md v2 exactly.
 * Single schema package, role-scoped writes.
 */

import { appSchema, tableSchema } from '@nozbe/watermelondb';

export const TABLE_SCHEMA_SPECS = [
    // Identity (one row per device - this device's own persona)
    {
      name: 'identity',
      columns: [
        { name: 'did', type: 'string', isIndexed: true },
        { name: 'display_name', type: 'string', isOptional: true },
        { name: 'public_key', type: 'string' }, // base64
        { name: 'default_radius_km', type: 'number', isOptional: true },
        { name: 'is_available', type: 'number', isOptional: true }, // boolean as int
        { name: 'onion_address', type: 'string', isOptional: true },
        { name: 'created_at', type: 'number' },
        { name: 'updated_at', type: 'number' },
      ],
    },

    // Contacts (people this device has dealt with, keyed by DID)
    {
      name: 'contacts',
      columns: [
        { name: 'did', type: 'string', isIndexed: true },
        { name: 'display_name', type: 'string', isOptional: true },
        { name: 'onion_address', type: 'string', isOptional: true },
        { name: 'signal_address', type: 'string', isOptional: true },
        { name: 'signal_identity_key', type: 'string', isOptional: true },
        { name: 'last_seen_at', type: 'number', isOptional: true },
        { name: 'blocked', type: 'number', isOptional: true }, // boolean as int
        { name: 'created_at', type: 'number' },
      ],
    },

    // Catalog Items (fixed 8, seeded at install, read-only)
    {
      name: 'catalog_items',
      columns: [
        { name: 'display_name', type: 'string' },
        { name: 'sort_order', type: 'number' },
      ],
    },

    // Price Lists (Runner publishes, Customer caches)
    {
      name: 'price_lists',
      columns: [
        { name: 'runner_did', type: 'string', isIndexed: true },
        { name: 'published_at', type: 'number' },
        { name: 'delivery_fee_zar', type: 'string', isOptional: true },
        { name: 'signature', type: 'string' }, // base64 Ed25519
        { name: 'fetched_at', type: 'number', isOptional: true },
        { name: 'is_current', type: 'number' }, // boolean as int
      ],
    },

    // Runner Prices (per item per price list)
    {
      name: 'runner_prices',
      columns: [
        { name: 'price_list_id', type: 'string', isIndexed: true },
        { name: 'item_id', type: 'string', isIndexed: true },
        { name: 'price_zar', type: 'string' },
        { name: 'available', type: 'number' }, // boolean as int
      ],
    },

    // Converter (device-owned swaps and audit events; cached exchange offers)
    {
      name: 'swaps',
      columns: [
        { name: 'persona', type: 'string' },
        { name: 'direction', type: 'string' },
        { name: 'status', type: 'string' },
        { name: 'btc_amount_sat', type: 'number', isOptional: true },
        { name: 'btc_address', type: 'string', isOptional: true },
        { name: 'btc_txid', type: 'string', isOptional: true },
        { name: 'btc_refund_txid', type: 'string', isOptional: true },
        { name: 'xmr_amount_pico', type: 'number', isOptional: true },
        { name: 'xmr_subaddress', type: 'string', isOptional: true },
        { name: 'xmr_txid', type: 'string', isOptional: true },
        { name: 'zar_amount_cents', type: 'number', isOptional: true },
        { name: 'zar_reference', type: 'string', isOptional: true },
        { name: 'created_at', type: 'number' },
        { name: 'expires_at', type: 'number', isOptional: true },
        { name: 'completed_at', type: 'number', isOptional: true },
        { name: 'network_fee_btc', type: 'number', isOptional: true },
        { name: 'network_fee_xmr', type: 'number', isOptional: true },
        { name: 'service_fee_zar', type: 'number', isOptional: true },
        // Epoch milliseconds, like every other timestamp here. Set once the swap
        // reaches a terminal status; a NULL deadline is never purged. Purge also
        // refuses in-flight statuses, so a swap cannot be deleted mid-execution.
        { name: 'purge_after', type: 'number', isOptional: true },
      ],
    },
    {
      name: 'exchange_offers',
      columns: [
        { name: 'source', type: 'string', isIndexed: true },
        { name: 'direction', type: 'string' },
        { name: 'price_zar_per_xmr', type: 'string' },
        { name: 'min_amount', type: 'string' },
        { name: 'max_amount', type: 'string' },
        { name: 'payment_method', type: 'string', isOptional: true },
        { name: 'trader_rating', type: 'number', isOptional: true },
        { name: 'fetched_at', type: 'number' },
        { name: 'expires_at', type: 'number', isOptional: true },
      ],
    },
    {
      name: 'swap_events',
      columns: [
        { name: 'swap_id', type: 'string', isIndexed: true },
        { name: 'kind', type: 'string' },
        { name: 'observed_at', type: 'number' },
        { name: 'detail', type: 'string', isOptional: true },
      ],
    },

    // Orders (one wide table, per-column ownership)
    {
      name: 'orders',
      columns: [
        { name: 'customer_did', type: 'string', isIndexed: true },
        { name: 'runner_did', type: 'string', isIndexed: true },
        { name: 'status', type: 'string' },
        { name: 'dispute_state', type: 'string' },
        // Money (Customer writes, Runner reads)
        { name: 'total_zar', type: 'string' },
        { name: 'delivery_fee_zar', type: 'string', isOptional: true },
        { name: 'monero_subaddress', type: 'string', isOptional: true },
        { name: 'payment_txid', type: 'string', isOptional: true },
        { name: 'paid_at', type: 'number', isOptional: true },
        { name: 'expires_at', type: 'number', isOptional: true },
        { name: 'cancelled_by', type: 'string', isOptional: true },
        { name: 'cancel_reason', type: 'string', isOptional: true },
        // Delivery (Runner writes, Customer reads)
        { name: 'delivery_geohash', type: 'string', isOptional: true },
        { name: 'proof_cid', type: 'string', isOptional: true },
        { name: 'proof_key', type: 'string', isOptional: true },
        { name: 'delivered_at', type: 'number', isOptional: true },
        { name: 'confirmed_at', type: 'number', isOptional: true },
        { name: 'created_at', type: 'number' },
        { name: 'updated_at', type: 'number' },
        { name: 'purge_after', type: 'number', isOptional: true },
      ],
    },

    // Order Items (price snapshot at order time)
    {
      name: 'order_items',
      columns: [
        { name: 'order_id', type: 'string', isIndexed: true },
        { name: 'item_id', type: 'string', isIndexed: true },
        { name: 'display_name', type: 'string' },
        { name: 'quantity', type: 'number' },
        { name: 'unit_price_zar', type: 'string' },
        { name: 'line_total_zar', type: 'string' },
      ],
    },

    // Payment Events (audit trail)
    {
      name: 'payment_events',
      columns: [
        { name: 'order_id', type: 'string', isIndexed: true },
        { name: 'provider', type: 'string' },
        { name: 'kind', type: 'string' },
        { name: 'observed_at', type: 'number' },
        { name: 'detail', type: 'string', isOptional: true },
      ],
    },

    // Messages (decrypted body, envelope only in outbox)
    {
      name: 'messages',
      columns: [
        { name: 'order_id', type: 'string', isIndexed: true },
        { name: 'direction', type: 'string' },
        { name: 'sender_did', type: 'string', isIndexed: true },
        { name: 'recipient_did', type: 'string', isIndexed: true },
        { name: 'body', type: 'string', isOptional: true },
        { name: 'envelope', type: 'string', isOptional: true }, // base64, outbox only
        { name: 'delivery_state', type: 'string' },
        { name: 'attempts', type: 'number' },
        { name: 'sent_at', type: 'number', isOptional: true },
        { name: 'received_at', type: 'number', isOptional: true },
        { name: 'read_at', type: 'number', isOptional: true },
        { name: 'purge_after', type: 'number', isOptional: true },
      ],
    },

    // Proof Bundles (Runner writes capture, Customer writes verdict)
    {
      name: 'proof_bundles',
      columns: [
        { name: 'order_id', type: 'string', isIndexed: true },
        // Runner-written
        { name: 'cid', type: 'string' },
        { name: 'captured_at', type: 'number', isOptional: true },
        { name: 'capture_geohash', type: 'string', isOptional: true },
        { name: 'signature_valid', type: 'number', isOptional: true }, // boolean as int
        { name: 'uploaded_at', type: 'number' },
        // Customer-written
        { name: 'verified_at', type: 'number', isOptional: true },
        { name: 'verification_result', type: 'string', isOptional: true },
        { name: 'verification_note', type: 'string', isOptional: true },
        { name: 'purge_after', type: 'number', isOptional: true },
      ],
    },

    // Wallet Metadata (independent local wallet metadata in Customer and Runner apps)
    {
      name: 'wallet_metadata',
      columns: [
        { name: 'primary_address', type: 'string', isOptional: true },
        { name: 'account_index', type: 'number' },
        { name: 'restore_height', type: 'number', isOptional: true },
        { name: 'last_sync_height', type: 'number', isOptional: true },
        { name: 'last_sync_at', type: 'number', isOptional: true },
      ],
    },

    // Mirrors (read-only on device, synced from admin service)
    // Strikes (Customer device only - Runner app excludes this table)
    {
      name: 'strikes',
      columns: [
        { name: 'subject_did', type: 'string', isIndexed: true },
        { name: 'reason', type: 'string' },
        { name: 'issued_at', type: 'number' },
        { name: 'acknowledged_at', type: 'number', isOptional: true },
      ],
    },

    // Runner Directory (both apps)
    {
      name: 'runner_directory',
      columns: [
        { name: 'runner_did', type: 'string', isIndexed: true },
        { name: 'display_name', type: 'string', isOptional: true },
        { name: 'onion_address', type: 'string' },
        { name: 'approved_at', type: 'number', isOptional: true },
        { name: 'banned_at', type: 'number', isOptional: true },
        { name: 'ban_reason', type: 'string', isOptional: true },
        { name: 'current_price_list_id', type: 'string', isOptional: true },
        { name: 'last_active_at', type: 'number', isOptional: true },
      ],
    },

    // Platform Settings (both apps)
    {
      name: 'platform_settings',
      columns: [
        { name: 'key', type: 'string', isIndexed: true },
        { name: 'value', type: 'string' },
        { name: 'updated_at', type: 'number' },
      ],
    },

    // Disputes (Customer device: draft locally, upload when Tor returns; Runner: read-only)
    {
      name: 'disputes',
      columns: [
        { name: 'order_id', type: 'string', isIndexed: true },
        { name: 'customer_did', type: 'string', isIndexed: true },
        { name: 'runner_did', type: 'string', isIndexed: true },
        { name: 'reason', type: 'string' },
        { name: 'proof_cid', type: 'string', isOptional: true },
        { name: 'proof_key_shared', type: 'number' }, // boolean as int
        { name: 'status', type: 'string' },
        { name: 'created_at', type: 'number' },
        { name: 'resolved_at', type: 'number', isOptional: true },
        { name: 'admin_response', type: 'string', isOptional: true },
      ],
    },

    // Sync State (local bookkeeping)
    {
      name: 'sync_state',
      columns: [
        { name: 'source', type: 'string', isIndexed: true },
        { name: 'last_success_at', type: 'number', isOptional: true },
        { name: 'cursor', type: 'string', isOptional: true },
        { name: 'last_error', type: 'string', isOptional: true },
      ],
    },
] satisfies Parameters<typeof tableSchema>[0][];

export const schema = appSchema({
  version: 3,
  tables: TABLE_SCHEMA_SPECS.map((table) => tableSchema(table)),
});

// Table names as constants for type safety
export const TABLES = {
  IDENTITY: 'identity',
  CONTACTS: 'contacts',
  CATALOG_ITEMS: 'catalog_items',
  PRICE_LISTS: 'price_lists',
  RUNNER_PRICES: 'runner_prices',
  SWAPS: 'swaps',
  EXCHANGE_OFFERS: 'exchange_offers',
  SWAP_EVENTS: 'swap_events',
  ORDERS: 'orders',
  ORDER_ITEMS: 'order_items',
  PAYMENT_EVENTS: 'payment_events',
  MESSAGES: 'messages',
  PROOF_BUNDLES: 'proof_bundles',
  WALLET_METADATA: 'wallet_metadata',
  STRIKES: 'strikes',
  RUNNER_DIRECTORY: 'runner_directory',
  PLATFORM_SETTINGS: 'platform_settings',
  DISPUTES: 'disputes',
  SYNC_STATE: 'sync_state',
} as const;

export type TableName = typeof TABLES[keyof typeof TABLES];

/**
 * Column names for each table, derived from TABLE_SCHEMA_SPECS rather than
 * hand-copied. The previous literal map had already drifted (it lacked
 * `swaps.purge_after`), and a stale column list silently breaks query building.
 * `id` is WatermelonDB's implicit primary key.
 */
export const COLUMNS: Record<string, readonly string[]> = Object.fromEntries(
  TABLE_SCHEMA_SPECS.map((table) => [
    table.name,
    ['id', ...table.columns.map((column) => column.name)],
  ]),
);