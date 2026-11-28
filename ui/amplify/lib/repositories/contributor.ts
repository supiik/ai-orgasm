import { getItem, partitionKey, queryByPartitionKey, queryIndex, saveItem } from './base'
import { CONTRIBUTOR_PII, orgSubject, READERS, vault } from '../pii'

const TABLE = () => process.env.DYNAMODB_TABLE_CONTRIBUTORS ?? ''
const ENTITY_TYPE = 'CONTRIBUTOR'

export interface ContributorItem {
  pk: string
  sk: string
  id: bigint
  tenantId: number
  name: string
  email?: string
  avatarUrl?: string
  cognitoSub?: string
  /** Self-service promote/demote by another org admin — see services/contributor.ts's setOrgAdmin. */
  orgAdmin?: boolean
  /** Set once the contributor completes the Spotify OAuth connect flow — see lib/services/spotify.ts. */
  spotify?: SpotifyConnection
  createdAt: string
  updatedAt: string
  deletedAt?: string
  version?: number
}

export interface SpotifyConnection {
  spotifyUserId: string
  accessToken: string
  refreshToken: string
  /** ISO-8601 instant. */
  expiresAt: string
}

/** decrypt the personal fields (no-op for plain records or when encryption is off); erased org key → empty name */
async function open(item: ContributorItem | undefined): Promise<ContributorItem | undefined> {
  const v = vault()
  if (!item || !v) return item
  const out = await v.open(item, orgSubject(item.tenantId))
  if (out.erased) {
    const { erased: _e, ...rest } = out
    return { ...rest, name: rest.name ?? '' }
  }
  return out
}
const openAll = (items: ContributorItem[]) => Promise.all(items.map((i) => open(i) as Promise<ContributorItem>))

export function contributorKey(tenantId: number, id: bigint) {
  return { pk: partitionKey(tenantId, ENTITY_TYPE), sk: id.toString() }
}

export async function findContributorById(tenantId: number, id: bigint): Promise<ContributorItem | undefined> {
  const { pk, sk } = contributorKey(tenantId, id)
  return open(await getItem<ContributorItem>(TABLE(), pk, sk))
}

export async function findAllContributorsByTenant(tenantId: number): Promise<ContributorItem[]> {
  return openAll(await queryByPartitionKey<ContributorItem>(TABLE(), partitionKey(tenantId, ENTITY_TYPE)))
}

/** Assumes cognitoSub is unique by convention; DynamoDB does not enforce it for a GSI partition key. */
export async function findContributorByCognitoSub(cognitoSub: string): Promise<ContributorItem | undefined> {
  const items = await queryIndex<ContributorItem>(TABLE(), 'byCognitoSub', 'cognitoSub = :sub', { ':sub': cognitoSub })
  return open(items[0])
}

/** In-memory filter over the tenant's already-fetched Query result — no GSI needed at this table's scale. */
export async function findContributorByEmail(tenantId: number, email: string): Promise<ContributorItem | undefined> {
  const items = await findAllContributorsByTenant(tenantId)
  return items.find((c) => c.email?.toLowerCase() === email.toLowerCase())
}

/** saves the full item with personal fields sealed into `pii`; returns the plain item with its new version */
export async function saveContributor(item: ContributorItem): Promise<ContributorItem> {
  const v = vault()
  if (!v) return saveItem(TABLE(), item)
  const sealed = await v.seal(item, CONTRIBUTOR_PII, orgSubject(item.tenantId), READERS)
  const saved = await saveItem(TABLE(), sealed)
  return { ...item, version: saved.version }
}
