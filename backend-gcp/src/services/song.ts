import { ConflictError, NotFoundError } from '../lib/errors.ts'
import { formatId, generateId, parseId } from '../lib/idGenerator.ts'
import type { SongItem, Store } from '../repositories/store.ts'
import type { PageRequest } from './contributor.ts'

export interface CreateSongRequest {
  artist: string
  name: string
  album?: string
  releaseYear?: number
  url?: string
}

export type UpdateSongRequest = CreateSongRequest

export interface SongResponse {
  id: string
  artist: string
  name: string
  album?: string
  releaseYear?: number
  url?: string
  version?: number
  createdAt: string
  updatedAt: string
  hasApprovedNomination: boolean
}

export function toSongResponse(item: SongItem, hasApprovedNomination = false): SongResponse {
  return {
    id: formatId('song', item.id),
    artist: item.artist,
    name: item.name,
    album: item.album,
    releaseYear: item.releaseYear,
    url: item.url,
    version: item.version,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    hasApprovedNomination,
  }
}

export function makeSongService(store: Store) {
  async function songHasApprovedNomination(songId: bigint): Promise<boolean> {
    const nominations = await store.nominations.findBySongId(songId)
    return nominations.some((n) => !n.deletedAt && n.status === 'APPROVED')
  }

  async function requireSongItem(tenantId: number, id: string): Promise<SongItem> {
    const item = await store.songs.findById(tenantId, parseId(id))
    if (!item || item.deletedAt) throw new NotFoundError(`Song not found: ${id}`)
    return item
  }

  return {
    requireSongItem,
    async createSong(tenantId: number, request: CreateSongRequest): Promise<SongResponse> {
      const id = generateId()
      const now = new Date().toISOString()
      const item: SongItem = {
        pk: `${tenantId}#SONG`,
        sk: id.toString(),
        id,
        tenantId,
        artist: request.artist,
        name: request.name,
        album: request.album,
        releaseYear: request.releaseYear,
        url: request.url,
        createdAt: now,
        updatedAt: now,
      }
      return toSongResponse(await store.songs.save(item))
    },
    async getSongById(tenantId: number, id: string): Promise<SongResponse | undefined> {
      const item = await store.songs.findById(tenantId, parseId(id))
      if (!item || item.deletedAt) return undefined
      return toSongResponse(item, await songHasApprovedNomination(item.id))
    },
    async listSongs(
      tenantId: number,
      filter: { name?: string },
      page: PageRequest | undefined,
    ): Promise<{ content: SongResponse[]; totalElements: number }> {
      const needle = filter.name?.trim().toLowerCase()
      const all = (await store.songs.findAllByTenant(tenantId))
        .filter((item) => !item.deletedAt)
        .filter((item) => !needle || item.name?.toLowerCase().includes(needle))

      const paged = page ? all.slice(page.page * page.size, page.page * page.size + page.size) : all
      const content = await Promise.all(
        paged.map(async (item) => toSongResponse(item, await songHasApprovedNomination(item.id))),
      )
      return { content, totalElements: all.length }
    },
    async updateSong(tenantId: number, id: string, request: UpdateSongRequest): Promise<SongResponse> {
      const existing = await requireSongItem(tenantId, id)
      if (await songHasApprovedNomination(existing.id)) {
        throw new ConflictError(`Song cannot be edited once it has been approved: ${id}`)
      }
      existing.artist = request.artist
      existing.name = request.name
      if (request.album !== undefined) existing.album = request.album
      if (request.releaseYear !== undefined) existing.releaseYear = request.releaseYear
      if (request.url !== undefined) existing.url = request.url
      existing.updatedAt = new Date().toISOString()
      return toSongResponse(await store.songs.save(existing), false)
    },
    async deleteSong(tenantId: number, id: string): Promise<void> {
      const existing = await requireSongItem(tenantId, id)
      existing.deletedAt = new Date().toISOString()
      await store.songs.save(existing)
    },
  }
}

export type SongService = ReturnType<typeof makeSongService>
