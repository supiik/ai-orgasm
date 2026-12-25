import { ValidationError } from '../lib/errors.ts'
import { createExternalPolicy } from '../lib/resilience.ts'

export const MIN_QUERY_LENGTH = 2
export const MAX_QUERY_LENGTH = 200
export const DEFAULT_LIMIT = 10
export const MAX_LIMIT = 25

export interface SongSearchHit {
  artist: string
  name: string
  album?: string
  releaseYear?: number
  url?: string
}

const fetchMusicBrainz = createExternalPolicy('MusicBrainz', 8000)

interface MbRecording {
  title?: string
  'first-release-date'?: string
  'artist-credit'?: { name?: string; artist?: { name?: string } }[]
  releases?: { title?: string; date?: string }[]
  id?: string
}

export async function searchMusicBrainz(query: string, limit: number): Promise<SongSearchHit[]> {
  const url = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(query)}&limit=${limit}&fmt=json`
  const res = await fetchMusicBrainz(url, {
    headers: { 'user-agent': 'orgasm-app/1.0 (https://github.com/supiik/ai-orgasm)', accept: 'application/json' },
  })
  if (!res.ok) return []
  const data = (await res.json()) as { recordings?: MbRecording[] }
  return (data.recordings ?? [])
    .map((r): SongSearchHit | null => {
      const artist = r['artist-credit']?.[0]?.name ?? r['artist-credit']?.[0]?.artist?.name
      if (!artist || !r.title) return null
      const dateStr = r['first-release-date'] ?? r.releases?.[0]?.date
      const year = dateStr ? Number.parseInt(dateStr.slice(0, 4), 10) : Number.NaN
      return {
        artist,
        name: r.title,
        album: r.releases?.[0]?.title,
        releaseYear: Number.isInteger(year) && year > 1800 ? year : undefined,
        url: r.id ? `https://musicbrainz.org/recording/${r.id}` : undefined,
      }
    })
    .filter((x): x is SongSearchHit => x !== null)
}

export function makeSongSearchService(searchFn = searchMusicBrainz) {
  return {
    async searchSongs(query: string | undefined, limit: number | undefined): Promise<SongSearchHit[]> {
      const q = query?.trim() ?? ''
      const errors: string[] = []
      if (q.length < MIN_QUERY_LENGTH) errors.push(`q must be at least ${MIN_QUERY_LENGTH} characters`)
      if (q.length > MAX_QUERY_LENGTH) errors.push(`q must be at most ${MAX_QUERY_LENGTH} characters`)
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) errors.push('limit must be a positive integer')
      if (errors.length) throw new ValidationError(errors)
      return searchFn(q, Math.min(limit ?? DEFAULT_LIMIT, MAX_LIMIT))
    },
  }
}
