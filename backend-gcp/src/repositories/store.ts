// Unified repository store over DocumentDb + optional PII Vault.
import type { Vault } from '@supiik/pico-security/crypto'
import type { DocumentDb } from '../ports.ts'
import { VersionConflictError } from '../lib/errors.ts'
import { CONTRIBUTOR_PII, orgSubject, READERS } from '../pii.ts'

export const partitionKey = (tenantId: number, entityType: string) => `${tenantId}#${entityType}`

export function toBigInt(value: unknown): bigint {
  return typeof value === 'bigint' ? value : BigInt(value as number | string)
}

export interface SpotifyConnection {
  spotifyUserId: string
  accessToken: string
  refreshToken: string
  expiresAt: string
}

export interface ContributorItem {
  pk: string
  sk: string
  id: bigint
  tenantId: number
  name: string
  email?: string
  avatarUrl?: string
  cognitoSub?: string
  orgAdmin?: boolean
  spotify?: SpotifyConnection
  createdAt: string
  updatedAt: string
  deletedAt?: string
  version?: number
}

export interface OrganizationItem {
  id: number
  slug: string
  name: string
  allowedDomain?: string
  inviteToken?: string
  suspendedAt?: string
  suspendedBy?: string
  suspendReason?: string
}

export interface LicenseItem {
  key: string
  note?: string
  maxMembers: number
  validUntil: string
  createdAt: string
  organizationId?: number
  activatedAt?: string
}

export type PlaylistStatus = 'NEW' | 'OPEN' | 'GUESSING' | 'UNDER_EVALUATION' | 'CLOSED' | 'PUBLISHED'

export interface PlaylistItem {
  pk: string
  sk: string
  id: bigint
  tenantId: number
  name: string
  description?: string
  status: PlaylistStatus
  ratingType?: string
  leadContributorId?: bigint
  deadline?: string
  guessingDeadline?: string
  spotifyPlaylistId?: string
  spotifyPlaylistUrl?: string
  maxNominationsPerContributor: number
  createdAt: string
  updatedAt: string
  deletedAt?: string
  version?: number
}

export interface SongItem {
  pk: string
  sk: string
  id: bigint
  tenantId: number
  artist: string
  name: string
  album?: string
  releaseYear?: number
  url?: string
  createdAt: string
  updatedAt: string
  deletedAt?: string
  version?: number
}

export type NominationStatus = 'PENDING' | 'APPROVED' | 'DECLINED'

export interface NominationItem {
  pk: string
  sk: string
  id: bigint
  tenantId: number
  playlistId: bigint
  songId: bigint
  nominatedById: bigint
  status: NominationStatus
  createdAt: string
  updatedAt: string
  deletedAt?: string
  version?: number
}

export interface GuessItem {
  pk: string
  sk: string
  id: bigint
  tenantId: number
  playlistId: bigint
  nominationId: bigint
  guesserId: bigint
  guessedContributorId: bigint
  createdAt: string
}

export interface GuessSubmissionItem {
  pk: string
  sk: string
  id: bigint
  tenantId: number
  playlistId: bigint
  contributorId: bigint
  createdAt: string
  updatedAt: string
  deletedAt?: string
  version?: number
}

export interface SongRatingItem {
  pk: string
  sk: string
  id: bigint
  tenantId: number
  playlistId: bigint
  contributorId: bigint
  nominationId: bigint
  points: number
  createdAt: string
  updatedAt: string
  deletedAt?: string
  version?: number
}

export interface PlaylistRankingItem {
  pk: string
  sk: string
  id: bigint
  tenantId: number
  playlistId: bigint
  contributorId: bigint
  rankPosition: number
  correctGuesses: number
  totalGuesses: number
  createdAt: string
  updatedAt: string
  deletedAt?: string
  version?: number
}

export function makeStore(db: DocumentDb, vault: Vault | null) {
  async function saveVersioned<T extends { pk: string; sk: string; version?: number }>(table: string, item: T): Promise<T> {
    const prev = item.version
    const next = { ...item, version: (prev ?? 0) + 1 }
    const ok = await db.put(
      table,
      { pk: item.pk, sk: item.sk, data: next as unknown as Record<string, unknown>, version: next.version },
      prev === undefined ? null : prev,
    )
    if (!ok) throw new VersionConflictError()
    return next
  }

  async function openContributor(item: ContributorItem | undefined): Promise<ContributorItem | undefined> {
    if (!item || !vault) return item
    const out = await vault.open(item, orgSubject(item.tenantId))
    if (out.erased) {
      const { erased: _e, ...rest } = out
      return { ...rest, name: rest.name ?? '' }
    }
    return out
  }

  const openContributors = (items: ContributorItem[]) => Promise.all(items.map((i) => openContributor(i) as Promise<ContributorItem>))

  const contributors = {
    key: (tenantId: number, id: bigint) => ({ pk: partitionKey(tenantId, 'CONTRIBUTOR'), sk: id.toString() }),
    async findById(tenantId: number, id: bigint) {
      const { pk, sk } = contributors.key(tenantId, id)
      return openContributor((await db.get('contributors', pk, sk)) as ContributorItem | undefined)
    },
    async findAllByTenant(tenantId: number) {
      const rows = (await db.query('contributors', partitionKey(tenantId, 'CONTRIBUTOR'))) as unknown as ContributorItem[]
      return openContributors(rows)
    },
    async findByCognitoSub(sub: string) {
      const rows = (await db.queryByField('contributors', 'cognitoSub', sub)) as unknown as ContributorItem[]
      return openContributor(rows[0])
    },
    async findByEmail(tenantId: number, email: string) {
      const rows = await contributors.findAllByTenant(tenantId)
      return rows.find((c) => c.email?.toLowerCase() === email.toLowerCase())
    },
    async save(item: ContributorItem) {
      if (!vault) return saveVersioned('contributors', item)
      const sealed = await vault.seal(item, CONTRIBUTOR_PII, orgSubject(item.tenantId), READERS)
      const saved = await saveVersioned('contributors', sealed as unknown as ContributorItem)
      return { ...item, version: saved.version }
    },
  }

  const organizations = {
    async findById(id: number) {
      return (await db.get('organizations', String(id), String(id))) as OrganizationItem | undefined
    },
    async findBySlug(slug: string) {
      const rows = (await db.queryByField('organizations', 'slug', slug)) as unknown as OrganizationItem[]
      return rows[0]
    },
    async findByInviteToken(token: string) {
      const rows = (await db.queryByField('organizations', 'inviteToken', token)) as unknown as OrganizationItem[]
      return rows[0]
    },
    async findAll() {
      return (await db.scan('organizations')) as unknown as OrganizationItem[]
    },
    async save(item: OrganizationItem) {
      await db.put('organizations', { pk: String(item.id), sk: String(item.id), data: item as unknown as Record<string, unknown> })
      return item
    },
    async insert(item: OrganizationItem) {
      return db.put('organizations', { pk: String(item.id), sk: String(item.id), data: item as unknown as Record<string, unknown> }, null)
    },
  }

  const licenses = {
    async findByKey(key: string) {
      return (await db.get('licenses', key, key)) as LicenseItem | undefined
    },
    async findByOrganization(organizationId: number) {
      const rows = (await db.queryByField('licenses', 'organizationId', organizationId)) as unknown as LicenseItem[]
      return rows.sort((a, b) => (b.activatedAt ?? '').localeCompare(a.activatedAt ?? ''))
    },
    async findAll() {
      return (await db.scan('licenses')) as unknown as LicenseItem[]
    },
    async activate(item: LicenseItem, organizationId: number, activatedAt: string) {
      const existing = await licenses.findByKey(item.key)
      if (!existing || existing.organizationId !== undefined) return false
      const updated: LicenseItem = { ...existing, organizationId, activatedAt }
      await db.put('licenses', { pk: item.key, sk: item.key, data: updated as unknown as Record<string, unknown> })
      return true
    },
  }

  const playlists = {
    key: (tenantId: number, id: bigint) => ({ pk: partitionKey(tenantId, 'PLAYLIST'), sk: id.toString() }),
    async findById(tenantId: number, id: bigint) {
      const { pk, sk } = playlists.key(tenantId, id)
      return (await db.get('playlists', pk, sk)) as PlaylistItem | undefined
    },
    async findAllByTenant(tenantId: number) {
      return (await db.query('playlists', partitionKey(tenantId, 'PLAYLIST'))) as unknown as PlaylistItem[]
    },
    save: (item: PlaylistItem) => saveVersioned('playlists', item),
  }

  const songs = {
    key: (tenantId: number, id: bigint) => ({ pk: partitionKey(tenantId, 'SONG'), sk: id.toString() }),
    async findById(tenantId: number, id: bigint) {
      const { pk, sk } = songs.key(tenantId, id)
      return (await db.get('songs', pk, sk)) as SongItem | undefined
    },
    async findAllByTenant(tenantId: number) {
      return (await db.query('songs', partitionKey(tenantId, 'SONG'))) as unknown as SongItem[]
    },
    save: (item: SongItem) => saveVersioned('songs', item),
  }

  const nominations = {
    key: (tenantId: number, id: bigint) => ({ pk: partitionKey(tenantId, 'NOMINATION'), sk: id.toString() }),
    async findById(tenantId: number, id: bigint) {
      const { pk, sk } = nominations.key(tenantId, id)
      return (await db.get('nominations', pk, sk)) as NominationItem | undefined
    },
    async findByPlaylistId(playlistId: bigint) {
      const rows = (await db.queryByField('nominations', 'playlistId', playlistId)) as unknown as NominationItem[]
      return rows.sort((a, b) => (a.songId < b.songId ? -1 : a.songId > b.songId ? 1 : 0))
    },
    async findAllByTenant(tenantId: number) {
      return (await db.query('nominations', partitionKey(tenantId, 'NOMINATION'))) as unknown as NominationItem[]
    },
    async existsForPlaylistAndSong(playlistId: bigint, songId: bigint) {
      const rows = await nominations.findByPlaylistId(playlistId)
      return rows.some((n) => toBigInt(n.songId) === songId)
    },
    async findBySongId(songId: bigint) {
      const rows = (await db.queryByField('nominations', 'songId', songId)) as unknown as NominationItem[]
      return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    },
    save: (item: NominationItem) => saveVersioned('nominations', item),
    async declinePending(playlistId: bigint, now: string) {
      const pending = (await nominations.findByPlaylistId(playlistId)).filter((n) => n.status === 'PENDING')
      for (const item of pending) {
        item.status = 'DECLINED'
        item.updatedAt = now
        await saveVersioned('nominations', item)
      }
      return pending.length
    },
  }

  const guesses = {
    key: (tenantId: number, id: bigint) => ({ pk: partitionKey(tenantId, 'GUESS'), sk: id.toString() }),
    async findByPlaylistId(playlistId: bigint) {
      const rows = (await db.queryByField('guesses', 'playlistId', playlistId)) as unknown as GuessItem[]
      return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    },
    async findAllByTenant(tenantId: number) {
      return (await db.query('guesses', partitionKey(tenantId, 'GUESS'))) as unknown as GuessItem[]
    },
    async save(item: GuessItem) {
      await db.put('guesses', { pk: item.pk, sk: item.sk, data: item as unknown as Record<string, unknown> })
      return item
    },
    delete: (tenantId: number, id: bigint) => {
      const { pk, sk } = guesses.key(tenantId, id)
      return db.delete('guesses', pk, sk)
    },
    async deleteByPlaylistAndGuesser(playlistId: bigint, guesserId: bigint) {
      const items = (await guesses.findByPlaylistId(playlistId)).filter((g) => toBigInt(g.guesserId) === guesserId)
      for (const item of items) await guesses.delete(item.tenantId, toBigInt(item.id))
    },
  }

  const guessSubmissions = {
    key: (tenantId: number, id: bigint) => ({ pk: partitionKey(tenantId, 'GUESS_SUBMISSION'), sk: id.toString() }),
    async findById(tenantId: number, id: bigint) {
      const { pk, sk } = guessSubmissions.key(tenantId, id)
      return (await db.get('guessSubmissions', pk, sk)) as GuessSubmissionItem | undefined
    },
    async exists(playlistId: bigint, contributorId: bigint) {
      const rows = (await db.queryByField('guessSubmissions', 'playlistId', playlistId)) as unknown as GuessSubmissionItem[]
      return rows.some((r) => toBigInt(r.contributorId) === contributorId)
    },
    async findAllByTenant(tenantId: number) {
      return (await db.query('guessSubmissions', partitionKey(tenantId, 'GUESS_SUBMISSION'))) as unknown as GuessSubmissionItem[]
    },
    save: (item: GuessSubmissionItem) => saveVersioned('guessSubmissions', item),
  }

  const songRatings = {
    key: (tenantId: number, id: bigint) => ({ pk: partitionKey(tenantId, 'SONG_RATING'), sk: id.toString() }),
    async findByPlaylistId(playlistId: bigint) {
      const rows = (await db.queryByField('songRatings', 'playlistId', playlistId)) as unknown as SongRatingItem[]
      return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    },
    async findAllByTenant(tenantId: number) {
      return (await db.query('songRatings', partitionKey(tenantId, 'SONG_RATING'))) as unknown as SongRatingItem[]
    },
    save: (item: SongRatingItem) => saveVersioned('songRatings', item),
    delete: (tenantId: number, id: bigint) => {
      const { pk, sk } = songRatings.key(tenantId, id)
      return db.delete('songRatings', pk, sk)
    },
    async deleteByPlaylistAndContributor(playlistId: bigint, contributorId: bigint) {
      const items = (await songRatings.findByPlaylistId(playlistId)).filter((r) => toBigInt(r.contributorId) === contributorId)
      for (const item of items) await songRatings.delete(item.tenantId, toBigInt(item.id))
    },
  }

  const playlistRankings = {
    key: (tenantId: number, id: bigint) => ({ pk: partitionKey(tenantId, 'PLAYLIST_RANKING'), sk: id.toString() }),
    async findByPlaylistId(playlistId: bigint) {
      const rows = (await db.queryByField('playlistRankings', 'playlistId', playlistId)) as unknown as PlaylistRankingItem[]
      return rows.sort((a, b) => a.rankPosition - b.rankPosition)
    },
    async findAllByTenant(tenantId: number) {
      return (await db.query('playlistRankings', partitionKey(tenantId, 'PLAYLIST_RANKING'))) as unknown as PlaylistRankingItem[]
    },
    save: (item: PlaylistRankingItem) => saveVersioned('playlistRankings', item),
  }

  return {
    contributors,
    organizations,
    licenses,
    playlists,
    songs,
    nominations,
    guesses,
    guessSubmissions,
    songRatings,
    playlistRankings,
  }
}

export type Store = ReturnType<typeof makeStore>
