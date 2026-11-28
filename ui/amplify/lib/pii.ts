// Personal data encryption (@supiik/pico-security/crypto + /kek, KEK shared per branch from aquarium /aquarium/<env>/kek).
// Contract with orgasm-admin (copy in its backend/src/orgasm/) — change both together.
//
// Which fields are personal data: a contributor's name, email, avatar URL and Spotify connection (OAuth tokens) are sealed
// into one `pii` attribute. Ids, tenant, cognitoSub (GSI), orgAdmin, timestamps stay readable — indexes and access checks
// need them. One DEK per organization (`org#<tenantId>`), wrapped for orgasm and orgasm-admin: name lookups happen on almost
// every request (lead contributor names, rankings), and a per-person key would mean one unwrap per row. Erasing a whole
// organization = deleting its DEK (crypto-shredding).
//
// Only the DynamoDB repositories seal/open; services, tests and MSW mocks see plain records. Without KEK (unit tests,
// DynamoDB Local) the vault is off and records are stored as before; old plain records are still read and get sealed on
// their next save.
import { makeVault } from '@supiik/pico-security/crypto'
import type { Vault } from '@supiik/pico-security/crypto'
import { itemDekStore, kekWrapper } from '@supiik/pico-security/kek'
import { awsKek, dynamoDekItems } from './awsKek'

export const APP = 'orgasm'
export const READERS = ['orgasm', 'orgasm-admin']
export const CONTRIBUTOR_PII = ['name', 'email', 'avatarUrl', 'spotify'] as const
export const orgSubject = (tenantId: number) => `org#${tenantId}`

let cached: Vault | null | undefined
/** null = encryption off (no KEK configured) */
export function vault(): Vault | null {
  if (cached !== undefined) return cached
  const kek = process.env.KEK
  const table = process.env.DYNAMODB_TABLE_CONTRIBUTORS
  cached = kek && table ? makeVault({ app: APP, wrapper: kekWrapper(kek, awsKek()), store: itemDekStore(dynamoDekItems(table)) }) : null
  return cached
}
/** tests only */
export function setVault(v: Vault | null | undefined) {
  cached = v
}
