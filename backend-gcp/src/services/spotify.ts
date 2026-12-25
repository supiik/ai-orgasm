import { createHmac, timingSafeEqual } from 'node:crypto'
import { ConflictError, NotFoundError, UnauthorizedError, UpstreamError, ValidationError } from '../lib/errors.ts'
import { createExternalPolicy } from '../lib/resilience.ts'
import type { SecretReader } from '../ports.ts'
import { toBigInt, type ContributorItem, type Store } from '../repositories/store.ts'
import type { PlaylistService } from './playlist.ts'

const SCOPES = 'playlist-modify-public playlist-modify-private'
const REFRESH_SKEW_MS = 60_000
const STATE_TTL_MS = 10 * 60_000

const fetchSpotify = createExternalPolicy('Spotify', 8000)

export interface SpotifyConfig {
  clientId: string
  clientSecret: string
  redirectUri: string
  stateSecret: string
}

export function mintSpotifyState(playlistId: string | undefined, secret: string): string {
  const payload = Buffer.from(JSON.stringify({ playlistId: playlistId ?? null, exp: Date.now() + STATE_TTL_MS })).toString('base64url')
  const sig = createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

export function verifySpotifyState(state: string, secret: string): { playlistId?: string } {
  const dot = state.indexOf('.')
  if (dot <= 0) throw new ValidationError(['Invalid Spotify state'])
  const payload = state.slice(0, dot)
  const sig = state.slice(dot + 1)
  const expected = createHmac('sha256', secret).update(payload).digest('base64url')
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new ValidationError(['Invalid Spotify state signature'])
  const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { playlistId: string | null; exp: number }
  if (Date.now() > parsed.exp) throw new ValidationError(['Spotify state expired'])
  return { playlistId: parsed.playlistId ?? undefined }
}

export function makeSpotifyService(store: Store, playlists: PlaylistService, secrets: SecretReader, secretPrefix: string) {
  let cachedConfig: SpotifyConfig | undefined

  async function getConfig(): Promise<SpotifyConfig> {
    if (cachedConfig) return cachedConfig
    const [clientId, clientSecret] = await Promise.all([
      secrets.get(`${secretPrefix}/spotify-client-id`),
      secrets.get(`${secretPrefix}/spotify-client-secret`),
    ])
    cachedConfig = {
      clientId: clientId ?? process.env.SPOTIFY_CLIENT_ID ?? '',
      clientSecret: clientSecret ?? process.env.SPOTIFY_CLIENT_SECRET ?? '',
      redirectUri: process.env.SPOTIFY_REDIRECT_URI ?? '',
      stateSecret: process.env.SPOTIFY_STATE_SECRET || clientSecret || 'dev-spotify-state-secret',
    }
    return cachedConfig
  }

  async function tokenRequest(cfg: SpotifyConfig, params: URLSearchParams) {
    const auth = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64')
    const res = await fetchSpotify('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        authorization: `Basic ${auth}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    })
    if (!res.ok) throw new UpstreamError(`Spotify token exchange failed (${res.status})`)
    const data = (await res.json()) as {
      access_token: string
      refresh_token?: string
      expires_in: number
    }
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? '',
      expiresAt: new Date(Date.now() + data.expires_in * 1000).toISOString(),
    }
  }

  async function spotifyApi<T>(accessToken: string, path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetchSpotify(`https://api.spotify.com/v1${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
        ...(init.headers ?? {}),
      },
    })
    if (res.status === 401) throw new UnauthorizedError('Spotify token expired')
    if (!res.ok) throw new UpstreamError(`Spotify API failed (${res.status})`)
    return (await res.json()) as T
  }

  async function requireContributor(tenantId: number, contributorId: bigint): Promise<ContributorItem> {
    const item = await store.contributors.findById(tenantId, contributorId)
    if (!item || item.deletedAt) throw new NotFoundError(`Contributor not found: ${contributorId}`)
    return item
  }

  async function forceRefresh(contributor: ContributorItem, cfg: SpotifyConfig): Promise<string> {
    const conn = contributor.spotify
    if (!conn) throw new ConflictError('Spotify is not connected')
    const tokens = await tokenRequest(cfg, new URLSearchParams({ grant_type: 'refresh_token', refresh_token: conn.refreshToken }))
    contributor.spotify = {
      spotifyUserId: conn.spotifyUserId,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken || conn.refreshToken,
      expiresAt: tokens.expiresAt,
    }
    contributor.updatedAt = new Date().toISOString()
    await store.contributors.save(contributor)
    return contributor.spotify.accessToken
  }

  async function withValidToken<T>(contributor: ContributorItem, cfg: SpotifyConfig, fn: (token: string) => Promise<T>): Promise<T> {
    const conn = contributor.spotify
    if (!conn) throw new ConflictError('Spotify is not connected')
    const token =
      Date.now() >= new Date(conn.expiresAt).getTime() - REFRESH_SKEW_MS
        ? await forceRefresh(contributor, cfg)
        : conn.accessToken
    try {
      return await fn(token)
    } catch (e) {
      if (!(e instanceof UnauthorizedError)) throw e
      return fn(await forceRefresh(contributor, cfg))
    }
  }

  return {
    async getAuthorizeUrl(playlistId: string | undefined) {
      const cfg = await getConfig()
      if (!cfg.clientId) throw new ConflictError('Spotify client is not configured')
      const state = mintSpotifyState(playlistId, cfg.stateSecret)
      const params = new URLSearchParams({
        client_id: cfg.clientId,
        response_type: 'code',
        redirect_uri: cfg.redirectUri,
        scope: SCOPES,
        state,
      })
      return { authorizeUrl: `https://accounts.spotify.com/authorize?${params}` }
    },

    async getConnectionStatus(tenantId: number, contributorId: bigint) {
      const contributor = await requireContributor(tenantId, contributorId)
      return { connected: contributor.spotify !== undefined }
    },

    async handleCallback(tenantId: number, contributorId: bigint, code: string, state: string) {
      const cfg = await getConfig()
      const { playlistId } = verifySpotifyState(state, cfg.stateSecret)
      const tokens = await tokenRequest(
        cfg,
        new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri }),
      )
      const me = await spotifyApi<{ id: string }>(tokens.accessToken, '/me')
      const contributor = await requireContributor(tenantId, contributorId)
      contributor.spotify = {
        spotifyUserId: me.id,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
      }
      contributor.updatedAt = new Date().toISOString()
      await store.contributors.save(contributor)
      return { playlistId }
    },

    async exportPlaylist(tenantId: number, playlistId: string, actorId: bigint) {
      const cfg = await getConfig()
      const playlist = await playlists.requirePlaylistItem(tenantId, playlistId)
      if (playlist.leadContributorId === undefined || toBigInt(playlist.leadContributorId) !== actorId) {
        throw new ConflictError('Only the lead contributor can export this playlist to Spotify')
      }
      const contributor = await requireContributor(tenantId, actorId)
      const nominations = (await store.nominations.findByPlaylistId(toBigInt(playlist.id))).filter(
        (n) => !n.deletedAt && n.status === 'APPROVED',
      )

      const uris: string[] = []
      const skippedSongs: string[] = []

      await withValidToken(contributor, cfg, async (token) => {
        for (const nom of nominations) {
          const song = await store.songs.findById(tenantId, toBigInt(nom.songId))
          if (!song) continue
          const q = encodeURIComponent(`track:${song.name} artist:${song.artist}`)
          const search = await spotifyApi<{ tracks?: { items?: { uri: string }[] } }>(
            token,
            `/search?q=${q}&type=track&limit=1`,
          )
          const uri = search.tracks?.items?.[0]?.uri
          if (uri) uris.push(uri)
          else skippedSongs.push(`${song.artist} - ${song.name}`)
        }

        let spId = playlist.spotifyPlaylistId
        let spUrl = playlist.spotifyPlaylistUrl
        if (!spId) {
          const created = await spotifyApi<{ id: string; external_urls?: { spotify?: string } }>(
            token,
            `/users/${encodeURIComponent(contributor.spotify!.spotifyUserId)}/playlists`,
            {
              method: 'POST',
              body: JSON.stringify({ name: playlist.name, description: playlist.description ?? '', public: false }),
            },
          )
          spId = created.id
          spUrl = created.external_urls?.spotify ?? `https://open.spotify.com/playlist/${spId}`
        }

        if (uris.length > 0) {
          await spotifyApi(token, `/playlists/${encodeURIComponent(spId)}/tracks`, {
            method: 'PUT',
            body: JSON.stringify({ uris: uris.slice(0, 100) }),
          })
        }

        playlist.spotifyPlaylistId = spId
        playlist.spotifyPlaylistUrl = spUrl
        playlist.updatedAt = new Date().toISOString()
        await store.playlists.save(playlist)
      })

      return {
        spotifyPlaylistId: playlist.spotifyPlaylistId!,
        spotifyPlaylistUrl: playlist.spotifyPlaylistUrl!,
        matchedCount: uris.length,
        skippedSongs,
      }
    },
  }
}
