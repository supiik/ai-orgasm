// Ports (hexagonal architecture) decoupling orgasm domain logic from cloud providers (GCP Firestore, Secret Manager, Identity Platform).

export interface StoredRecord {
  pk: string
  sk: string
  data: Record<string, unknown>
  version?: number
}

export interface DocumentDb {
  get(table: string, pk: string, sk: string): Promise<Record<string, unknown> | undefined>
  /** Returns all items in a partition (pk), sorted ascending by sk. */
  query(table: string, pk: string): Promise<Record<string, unknown>[]>
  /** Queries items across a table by an indexed attribute (replaces DynamoDB GSIs). */
  queryByField(table: string, field: string, value: string | number | bigint): Promise<Record<string, unknown>[]>
  /** Scans an entire small directory table (only for global directories like organizations/licenses). */
  scan(table: string): Promise<Record<string, unknown>[]>
  /**
   * Writes the full record.
   * expect = undefined -> unconditional overwrite
   * expect = null -> create only if absent (returns false on conflict)
   * expect = number -> optimistic concurrency check on version (returns false on mismatch)
   */
  put(table: string, item: StoredRecord, expect?: number | null): Promise<boolean>
  delete(table: string, pk: string, sk: string): Promise<void>
}

export interface SecretReader {
  get(name: string, opts?: { decrypt?: boolean }): Promise<string | null>
}

export interface IdentityDirectory {
  findSubByEmail(email: string): Promise<string | undefined>
}
