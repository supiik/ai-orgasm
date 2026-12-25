import { ConflictError, NotFoundError } from '../lib/errors.ts'
import { formatId, generateId, parseId } from '../lib/idGenerator.ts'
import { memoize } from '../lib/memo.ts'
import {
  toBigInt,
  type GuessItem,
  type NominationItem,
  type NominationStatus,
  type PlaylistItem,
  type Store,
} from '../repositories/store.ts'
import type { PageRequest } from './contributor.ts'
import type { PlaylistResponse, PlaylistService } from './playlist.ts'

export interface OpenPlaylistRequest {
  deadline: string
}

export interface NominateSongRequest {
  songId: string
}

export interface NominationResponse {
  id: string
  playlistId: string
  songId: string
  nominatedById: string
  status: NominationStatus
  version?: number
  createdAt: string
  updatedAt: string
}

export interface SongNominationResponse {
  id: string
  playlistId: string
  playlistName?: string
  nominatedById: string
  nominatedByName?: string
  status: NominationStatus
}

export interface GuessSelection {
  nominationId: string
  guessedContributorId: string
}

export interface SubmitGuessesRequest {
  guesses?: GuessSelection[]
}

export interface GuessResponse {
  nominationId: string
  guesserId: string
  guessedContributorId: string
}

export interface RankingResponse {
  playlistId: string
  playlistName?: string
  contributorId: string
  contributorName?: string
  contributorAvatarUrl?: string
  rankPosition: number
  correctGuesses: number
  totalGuesses: number
}

export interface RatingEntry {
  nominationId: string
  points: number
}

export interface SubmitRatingsRequest {
  ratings: RatingEntry[]
}

export interface SongRatingResponse {
  nominationId: string
  contributorId: string
  contributorName?: string
  points: number
}

const RATING_POINTS: Record<string, number[]> = {
  LINEAR: [1, 2, 3],
  FIBONACCI: [5, 8, 13],
  BEST_SONG: [1],
}

function isLeadContributor(playlist: PlaylistItem, contributorDbId: bigint): boolean {
  return playlist.leadContributorId !== undefined && toBigInt(playlist.leadContributorId) === contributorDbId
}

function toNominationResponse(item: NominationItem): NominationResponse {
  return {
    id: formatId('nom', toBigInt(item.id)),
    playlistId: formatId('play', toBigInt(item.playlistId)),
    songId: formatId('song', toBigInt(item.songId)),
    nominatedById: formatId('cont', toBigInt(item.nominatedById)),
    status: item.status,
    version: item.version,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  }
}

function validateRatings(ratingType: string, ratings: RatingEntry[]): void {
  const expected = RATING_POINTS[ratingType]
  if (!expected) throw new ConflictError(`Unknown rating type: ${ratingType}`)
  const submitted = ratings.map((r) => r.points).sort((a, b) => a - b)
  if (submitted.length !== expected.length || !submitted.every((v, i) => v === expected[i])) {
    throw new ConflictError(`Ratings must be exactly ${JSON.stringify(expected)}`)
  }
}

export function makeOrgasmService(store: Store, playlists: PlaylistService) {
  async function requireSong(tenantId: number, songId: bigint): Promise<void> {
    const item = await store.songs.findById(tenantId, songId)
    if (!item || item.deletedAt) throw new NotFoundError(`Song not found: ${songId}`)
  }

  async function requireNomination(tenantId: number, nominationId: string): Promise<NominationItem> {
    const item = await store.nominations.findById(tenantId, parseId(nominationId))
    if (!item || item.deletedAt) throw new NotFoundError(`Nomination not found: ${nominationId}`)
    return item
  }

  async function reviewNomination(
    tenantId: number,
    nominationId: string,
    actorId: bigint,
    newStatus: NominationStatus,
  ): Promise<NominationResponse> {
    const nomination = await requireNomination(tenantId, nominationId)
    if (nomination.status !== 'PENDING') throw new ConflictError('Nomination is not pending')

    const playlist = await playlists.requirePlaylistItem(tenantId, formatId('play', toBigInt(nomination.playlistId)))
    if (!isLeadContributor(playlist, actorId)) {
      throw new ConflictError('Only the lead contributor can review nominations')
    }

    nomination.status = newStatus
    nomination.updatedAt = new Date().toISOString()
    return toNominationResponse(await store.nominations.save(nomination))
  }

  async function saveRankingsForPlaylist(tenantId: number, playlistDbId: bigint): Promise<void> {
    const nominations = await store.nominations.findByPlaylistId(playlistDbId)
    const approvedNominators = new Map<string, bigint>()
    for (const n of nominations) {
      if (n.status === 'APPROVED') approvedNominators.set(toBigInt(n.id).toString(), toBigInt(n.nominatedById))
    }

    const guesses = await store.guesses.findByPlaylistId(playlistDbId)
    const byGuesser = new Map<string, GuessItem[]>()
    for (const g of guesses) {
      const key = toBigInt(g.guesserId).toString()
      const list = byGuesser.get(key) ?? []
      list.push(g)
      byGuesser.set(key, list)
    }

    const tallies = [...byGuesser.entries()]
      .map(([, items]) => {
        const guesserId = toBigInt(items[0].guesserId)
        const total = items.length
        const correct = items.filter((item) => {
          const nominator = approvedNominators.get(toBigInt(item.nominationId).toString())
          return nominator !== undefined && nominator === toBigInt(item.guessedContributorId)
        }).length
        return { guesserId, correct, total }
      })
      .sort((a, b) => b.correct - a.correct)

    const now = new Date().toISOString()
    let rank = 0
    let previousCorrect = -1
    let position = 0
    for (const tally of tallies) {
      position++
      if (tally.correct !== previousCorrect) {
        rank = position
        previousCorrect = tally.correct
      }

      const id = generateId()
      await store.playlistRankings.save({
        pk: `${tenantId}#PLAYLIST_RANKING`,
        sk: id.toString(),
        id,
        tenantId,
        playlistId: playlistDbId,
        contributorId: tally.guesserId,
        rankPosition: rank,
        correctGuesses: tally.correct,
        totalGuesses: tally.total,
        createdAt: now,
        updatedAt: now,
      })
    }
  }

  return {
    async openPlaylist(tenantId: number, playlistId: string, actorId: bigint, request: OpenPlaylistRequest): Promise<PlaylistResponse> {
      const playlist = await playlists.requirePlaylistItem(tenantId, playlistId)
      if (playlist.status !== 'NEW') throw new ConflictError('Playlist must be NEW to open')
      playlist.deadline = request.deadline
      playlist.leadContributorId = actorId
      playlist.status = 'OPEN'
      playlist.updatedAt = new Date().toISOString()
      return playlists.toPlaylistResponse(tenantId, await store.playlists.save(playlist))
    },

    async findPlaylistsByContributor(
      tenantId: number,
      contributorId: string,
      page: PageRequest | undefined,
    ): Promise<{ content: PlaylistResponse[]; totalElements: number }> {
      const parsedId = parseId(contributorId)
      const all = (await store.playlists.findAllByTenant(tenantId))
        .filter((item) => !item.deletedAt)
        .filter((item) => item.leadContributorId !== undefined && toBigInt(item.leadContributorId) === parsedId)
      const paged = page ? all.slice(page.page * page.size, page.page * page.size + page.size) : all
      return { content: await playlists.toPlaylistResponses(tenantId, paged), totalElements: all.length }
    },

    async findPlaylistsContributedByContributor(
      tenantId: number,
      contributorId: string,
      page: PageRequest | undefined,
    ): Promise<{ content: PlaylistResponse[]; totalElements: number }> {
      const parsedId = parseId(contributorId)
      const nominations = (await store.nominations.findAllByTenant(tenantId))
        .filter((n) => !n.deletedAt && toBigInt(n.nominatedById) === parsedId)
      const playlistIds = new Set(nominations.map((n) => toBigInt(n.playlistId)))
      const all = (await store.playlists.findAllByTenant(tenantId))
        .filter((item) => !item.deletedAt && playlistIds.has(toBigInt(item.id)))
      const paged = page ? all.slice(page.page * page.size, page.page * page.size + page.size) : all
      return { content: await playlists.toPlaylistResponses(tenantId, paged), totalElements: all.length }
    },

    async nominateSong(
      tenantId: number,
      playlistId: string,
      actorId: bigint,
      request: NominateSongRequest,
    ): Promise<NominationResponse> {
      const playlist = await playlists.requirePlaylistItem(tenantId, playlistId)
      if (playlist.status !== 'OPEN') throw new ConflictError('Playlist must be OPEN to nominate a song')
      if (playlist.deadline && new Date() > new Date(playlist.deadline)) {
        throw new ConflictError('Nomination deadline has passed')
      }
      const songId = parseId(request.songId)
      await requireSong(tenantId, songId)
      const playlistDbId = parseId(playlistId)
      if (await store.nominations.existsForPlaylistAndSong(playlistDbId, songId)) {
        throw new ConflictError('Song has already been nominated for this playlist')
      }
      const existing = await store.nominations.findByPlaylistId(playlistDbId)
      const activeCount = existing.filter((n) => toBigInt(n.nominatedById) === actorId && n.status !== 'DECLINED').length
      if (activeCount >= playlist.maxNominationsPerContributor) {
        throw new ConflictError('Contributor has reached the maximum number of nominations for this playlist')
      }
      const now = new Date().toISOString()
      const id = generateId()
      return toNominationResponse(
        await store.nominations.save({
          pk: `${tenantId}#NOMINATION`,
          sk: id.toString(),
          id,
          tenantId,
          playlistId: playlistDbId,
          songId,
          nominatedById: actorId,
          status: 'PENDING',
          createdAt: now,
          updatedAt: now,
        }),
      )
    },

    async findNominations(
      _tenantId: number,
      playlistId: string,
      page: PageRequest | undefined,
    ): Promise<{ content: NominationResponse[]; totalElements: number }> {
      const playlistDbId = parseId(playlistId)
      const all = (await store.nominations.findByPlaylistId(playlistDbId)).filter((item) => !item.deletedAt)
      const paged = page ? all.slice(page.page * page.size, page.page * page.size + page.size) : all
      return { content: paged.map(toNominationResponse), totalElements: all.length }
    },

    async findNominationsBySong(tenantId: number, songId: string): Promise<SongNominationResponse[]> {
      const songDbId = parseId(songId)
      const items = (await store.nominations.findBySongId(songDbId)).filter((item) => !item.deletedAt)
      const lookupPlaylist = memoize((id: bigint) => store.playlists.findById(tenantId, id))
      const lookupContributor = memoize((id: bigint) => store.contributors.findById(tenantId, id))
      return Promise.all(
        items.map(async (item) => {
          const playlist = await lookupPlaylist(toBigInt(item.playlistId))
          const nominatedBy = await lookupContributor(toBigInt(item.nominatedById))
          return {
            id: formatId('nom', toBigInt(item.id)),
            playlistId: formatId('play', toBigInt(item.playlistId)),
            playlistName: playlist?.name,
            nominatedById: formatId('cont', toBigInt(item.nominatedById)),
            nominatedByName: nominatedBy?.name,
            status: item.status,
          }
        }),
      )
    },

    approveNomination: (tenantId: number, nominationId: string, actorId: bigint) =>
      reviewNomination(tenantId, nominationId, actorId, 'APPROVED'),

    declineNomination: (tenantId: number, nominationId: string, actorId: bigint) =>
      reviewNomination(tenantId, nominationId, actorId, 'DECLINED'),

    async startGuessing(tenantId: number, playlistId: string, actorId: bigint): Promise<PlaylistResponse> {
      const playlist = await playlists.requirePlaylistItem(tenantId, playlistId)
      if (playlist.status !== 'OPEN') throw new ConflictError('Playlist must be OPEN to start guessing')
      if (!isLeadContributor(playlist, actorId)) throw new ConflictError('Only the lead contributor can start guessing')

      const playlistDbId = parseId(playlistId)
      const deadlinePassed = !playlist.deadline || new Date() > new Date(playlist.deadline)
      const nominations = (await store.nominations.findByPlaylistId(playlistDbId)).filter((item) => !item.deletedAt)
      const noPending = !nominations.some((item) => item.status === 'PENDING')
      if (!deadlinePassed && !noPending) {
        throw new ConflictError('Deadline has not passed and there are still pending nominations')
      }

      const now = new Date()
      const nowIso = now.toISOString()
      await store.nominations.declinePending(playlistDbId, nowIso)
      playlist.guessingDeadline = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString()
      playlist.status = 'GUESSING'
      playlist.updatedAt = nowIso
      return playlists.toPlaylistResponse(tenantId, await store.playlists.save(playlist))
    },

    async submitGuesses(tenantId: number, playlistId: string, actorId: bigint, request: SubmitGuessesRequest): Promise<void> {
      const playlist = await playlists.requirePlaylistItem(tenantId, playlistId)
      if (playlist.status !== 'GUESSING') throw new ConflictError('Playlist must be GUESSING to submit guesses')

      const playlistDbId = parseId(playlistId)
      await store.guesses.deleteByPlaylistAndGuesser(playlistDbId, actorId)

      const now = new Date().toISOString()
      if (request.guesses) {
        for (const selection of request.guesses) {
          const nominationDbId = parseId(selection.nominationId)
          const nomination = await store.nominations.findById(tenantId, nominationDbId)
          if (!nomination) throw new NotFoundError(`Nomination not found: ${selection.nominationId}`)
          const guessedContributorId = parseId(selection.guessedContributorId)
          const id = generateId()
          await store.guesses.save({
            pk: `${tenantId}#GUESS`,
            sk: id.toString(),
            id,
            tenantId,
            playlistId: playlistDbId,
            nominationId: nominationDbId,
            guesserId: actorId,
            guessedContributorId,
            createdAt: now,
          })
        }
      }

      if (!(await store.guessSubmissions.exists(playlistDbId, actorId))) {
        const id = generateId()
        await store.guessSubmissions.save({
          pk: `${tenantId}#GUESS_SUBMISSION`,
          sk: id.toString(),
          id,
          tenantId,
          playlistId: playlistDbId,
          contributorId: actorId,
          createdAt: now,
          updatedAt: now,
        })
      }
    },

    async getGuesses(playlistId: string): Promise<GuessResponse[]> {
      const items = await store.guesses.findByPlaylistId(parseId(playlistId))
      return items.map((item) => ({
        nominationId: formatId('nom', toBigInt(item.nominationId)),
        guesserId: formatId('cont', toBigInt(item.guesserId)),
        guessedContributorId: formatId('cont', toBigInt(item.guessedContributorId)),
      }))
    },

    async publishPlaylist(tenantId: number, playlistId: string, actorId: bigint): Promise<PlaylistResponse> {
      const playlist = await playlists.requirePlaylistItem(tenantId, playlistId)
      if (playlist.status !== 'GUESSING') throw new ConflictError('Playlist must be GUESSING to publish')
      if (!isLeadContributor(playlist, actorId)) throw new ConflictError('Only the lead contributor can publish')
      playlist.status = 'PUBLISHED'
      playlist.updatedAt = new Date().toISOString()
      const saved = await store.playlists.save(playlist)
      await saveRankingsForPlaylist(tenantId, parseId(playlistId))
      return playlists.toPlaylistResponse(tenantId, saved)
    },

    async getRankings(tenantId: number): Promise<RankingResponse[]> {
      const rankings = (await store.playlistRankings.findAllByTenant(tenantId))
        .filter((item) => !item.deletedAt)
        .sort((a, b) =>
          toBigInt(a.playlistId) < toBigInt(b.playlistId)
            ? -1
            : toBigInt(a.playlistId) > toBigInt(b.playlistId)
              ? 1
              : a.rankPosition - b.rankPosition,
        )

      const lookupPlaylist = memoize((id: bigint) => store.playlists.findById(tenantId, id))
      const lookupContributor = memoize((id: bigint) => store.contributors.findById(tenantId, id))
      return Promise.all(
        rankings.map(async (item) => {
          const playlist = await lookupPlaylist(toBigInt(item.playlistId))
          const contributor = await lookupContributor(toBigInt(item.contributorId))
          return {
            playlistId: formatId('play', toBigInt(item.playlistId)),
            playlistName: playlist?.name,
            contributorId: formatId('cont', toBigInt(item.contributorId)),
            contributorName: contributor?.name,
            contributorAvatarUrl: contributor?.avatarUrl,
            rankPosition: item.rankPosition,
            correctGuesses: item.correctGuesses,
            totalGuesses: item.totalGuesses,
          }
        }),
      )
    },

    async submitRatings(tenantId: number, playlistId: string, actorId: bigint, request: SubmitRatingsRequest): Promise<void> {
      const playlist = await playlists.requirePlaylistItem(tenantId, playlistId)
      if (playlist.status !== 'PUBLISHED') throw new ConflictError('Playlist must be PUBLISHED to submit ratings')
      if (!playlist.ratingType) throw new ConflictError('Playlist has no rating type configured')

      validateRatings(playlist.ratingType, request.ratings)
      const playlistDbId = parseId(playlistId)
      await store.songRatings.deleteByPlaylistAndContributor(playlistDbId, actorId)

      const now = new Date().toISOString()
      for (const entry of request.ratings) {
        const nominationDbId = parseId(entry.nominationId)
        const nomination = await store.nominations.findById(tenantId, nominationDbId)
        if (!nomination) throw new NotFoundError(`Nomination not found: ${entry.nominationId}`)
        if (toBigInt(nomination.nominatedById) === actorId) {
          throw new ConflictError('Cannot rate your own nomination')
        }
        const id = generateId()
        await store.songRatings.save({
          pk: `${tenantId}#SONG_RATING`,
          sk: id.toString(),
          id,
          tenantId,
          playlistId: playlistDbId,
          contributorId: actorId,
          nominationId: nominationDbId,
          points: entry.points,
          createdAt: now,
          updatedAt: now,
        })
      }
    },

    async getSongRatings(tenantId: number, playlistId: string): Promise<SongRatingResponse[]> {
      const items = (await store.songRatings.findByPlaylistId(parseId(playlistId))).filter((item) => !item.deletedAt)
      const lookupContributor = memoize((id: bigint) => store.contributors.findById(tenantId, id))
      return Promise.all(
        items.map(async (item) => {
          const contributor = await lookupContributor(toBigInt(item.contributorId))
          return {
            nominationId: formatId('nom', toBigInt(item.nominationId)),
            contributorId: formatId('cont', toBigInt(item.contributorId)),
            contributorName: contributor?.name,
            points: item.points,
          }
        }),
      )
    },
  }
}
