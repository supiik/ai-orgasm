// Unified HTTP router and auth/error boundary for orgasm (port of 52 Amplify Lambda handlers).
import type { Vault } from '@supiik/pico-security/crypto'
import { log } from '@supiik/pico-security/log'
import type { DocumentDb, IdentityDirectory, SecretReader } from './ports.ts'
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  NotLinkedError,
  SuspendedError,
  UnauthorizedError,
  UpstreamError,
  ValidationError,
  VersionConflictError,
} from './lib/errors.ts'
import { makeStore, toBigInt } from './repositories/store.ts'
import { makeSuspensionService } from './services/suspension.ts'
import { makeLicenseService } from './services/license.ts'
import { makeContributorService, toContributorResponse, type PageRequest } from './services/contributor.ts'
import { makeOrganizationService } from './services/organization.ts'
import { makeRegistrationService } from './services/registration.ts'
import { makeSongService } from './services/song.ts'
import { makePlaylistService } from './services/playlist.ts'
import { makeOrgasmService } from './services/orgasm.ts'
import { makeAdminService } from './services/admin.ts'
import { makeExportService } from './services/export.ts'
import { makeSongSearchService } from './services/songSearch.ts'
import { makeSpotifyService } from './services/spotify.ts'
import type { VerifiedClaims } from './gcp/verify.ts'

export const ADMIN_GROUP = 'admins'

export interface AppDeps {
  db: DocumentDb
  secrets: SecretReader
  directory: IdentityDirectory
  vault: Vault | null
}

export interface AppConfig {
  spotifyPrefix: string
  licenseEnforcement?: boolean
}

export interface AppRequest {
  method: string
  path: string
  query: Record<string, string>
  headers: Record<string, string | undefined>
  rawBody: string | null
  claims: VerifiedClaims | null
}

export interface AppResponse {
  statusCode: number
  headers: Record<string, string>
  body: string
}

const json = (statusCode: number, body: unknown): AppResponse => ({
  statusCode,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  body: body === undefined ? '' : JSON.stringify(body),
})

const noContent = (): AppResponse => ({
  statusCode: 204,
  headers: { 'cache-control': 'no-store' },
  body: '',
})

function parseJsonBody<T>(rawBody: string | null): T {
  if (!rawBody) throw new ValidationError(['Request body is required'])
  try {
    return JSON.parse(rawBody) as T
  } catch {
    throw new ValidationError(['Request body must be valid JSON'])
  }
}

function parsePage(query: Record<string, string>): PageRequest | undefined {
  if (query.page === undefined && query.size === undefined) return undefined
  const page = Number(query.page ?? 0)
  const size = Number(query.size ?? 20)
  if (!Number.isInteger(page) || page < 0 || !Number.isInteger(size) || size < 1 || size > 100) {
    throw new ValidationError(['Invalid pagination parameters'])
  }
  return { page, size }
}

function parseOrgId(raw: string): number {
  const id = Number(raw)
  if (!Number.isInteger(id) || id <= 0) throw new ValidationError(['Invalid organization id'])
  return id
}

function mapError(err: unknown): AppResponse {
  if (err instanceof ValidationError) return json(400, { error: 'validation_error', message: err.message, errors: err.errors })
  if (err instanceof UnauthorizedError) return json(401, { error: 'unauthorized', message: err.message })
  if (err instanceof NotLinkedError) return json(403, { error: 'not_linked', code: 'not_linked', message: err.message })
  if (err instanceof SuspendedError) return json(403, { error: 'suspended', code: 'suspended', message: err.message })
  if (err instanceof ForbiddenError) return json(403, { error: 'forbidden', message: err.message })
  if (err instanceof NotFoundError) return json(404, { error: 'not_found', message: err.message })
  if (err instanceof ConflictError || err instanceof VersionConflictError) {
    return json(409, { error: 'conflict', message: err.message })
  }
  if (err instanceof UpstreamError) return json(502, { error: 'upstream_error', message: err.message })
  log.error('Unhandled API error', err)
  return json(500, { error: 'internal_error', message: 'Internal server error' })
}

export function makeApp(deps: AppDeps, cfg: AppConfig) {
  const store = makeStore(deps.db, deps.vault)
  const suspension = makeSuspensionService(store)
  const license = makeLicenseService(store, () => cfg.licenseEnforcement ?? process.env.LICENSE_ENFORCEMENT === 'on')
  const contributors = makeContributorService(store, license)
  const organizations = makeOrganizationService(store, contributors)
  const registration = makeRegistrationService(store, license)
  const songs = makeSongService(store)
  const playlists = makePlaylistService(store)
  const orgasm = makeOrgasmService(store, playlists)
  const admin = makeAdminService(store, deps.directory)
  const exporter = makeExportService(store, admin)
  const songSearch = makeSongSearchService()
  const spotify = makeSpotifyService(store, playlists, deps.secrets, cfg.spotifyPrefix)

  async function requireAuth(req: AppRequest): Promise<VerifiedClaims> {
    if (!req.claims) throw new UnauthorizedError()
    return req.claims
  }

  async function requireAdmin(req: AppRequest): Promise<VerifiedClaims> {
    const claims = await requireAuth(req)
    if (!claims.groups.includes(ADMIN_GROUP)) throw new ForbiddenError('Administrator group membership required')
    return claims
  }

  async function requireMember(req: AppRequest, opts: { allowWithoutLicense?: boolean } = {}) {
    const claims = await requireAuth(req)
    const contributor = await store.contributors.findByCognitoSub(claims.sub)
    if (!contributor || contributor.deletedAt) throw new NotLinkedError()
    const tenantId = contributor.tenantId
    const contributorId = toBigInt(contributor.id)
    await suspension.assertNotSuspended(tenantId)
    if (req.method !== 'GET' && req.method !== 'OPTIONS' && !opts.allowWithoutLicense) {
      await license.assertWritable(tenantId)
    }
    return { claims, contributor, tenantId, contributorId }
  }

  return async function handle(req: AppRequest): Promise<AppResponse> {
    const { method, path, query } = req
    try {
      // Public health-check
      if ((path === '/api/health' || path === '/hello') && method === 'GET') {
        return json(200, { status: 'ok', service: 'orgasm' })
      }

      // Authenticated without contributor
      if (path === '/api/v1/organizations' && method === 'GET') {
        await requireAuth(req)
        return json(200, await organizations.listOrganizations())
      }
      const inviteLookup = path.match(/^\/api\/v1\/organizations\/invite\/([^/]+)$/)
      if (inviteLookup && method === 'GET') {
        await requireAuth(req)
        return json(200, await organizations.getOrganizationByInviteToken(decodeURIComponent(inviteLookup[1])))
      }
      if (path === '/api/v1/link' && method === 'POST') {
        const claims = await requireAuth(req)
        if (!claims.email) throw new ValidationError(['Authenticated account has no email claim'])
        const body = parseJsonBody<{ organizationSlug?: string; inviteToken?: string; name: string; avatarUrl?: string }>(req.rawBody)
        return json(200, await registration.linkContributor(body, claims.sub, claims.email))
      }

      // Admin endpoints
      if (path === '/api/v1/admin/organizations' && method === 'GET') {
        await requireAdmin(req)
        return json(200, await admin.listOrganizationsForAdmin())
      }
      if (path === '/api/v1/admin/organizations' && method === 'POST') {
        await requireAdmin(req)
        const body = parseJsonBody<{ slug: string; name: string; allowedDomain?: string }>(req.rawBody)
        return json(201, await admin.createOrganization(body))
      }
      const adminOrgMatch = path.match(/^\/api\/v1\/admin\/organizations\/(\d+)$/)
      if (adminOrgMatch && method === 'PUT') {
        await requireAdmin(req)
        const body = parseJsonBody<{ name: string; allowedDomain?: string }>(req.rawBody)
        return json(200, await admin.updateOrganization(parseOrgId(adminOrgMatch[1]), body))
      }
      const adminContMatch = path.match(/^\/api\/v1\/admin\/organizations\/(\d+)\/contributors$/)
      if (adminContMatch && method === 'GET') {
        await requireAdmin(req)
        return json(200, await admin.listOrganizationContributors(parseOrgId(adminContMatch[1])))
      }
      if (adminContMatch && method === 'POST') {
        await requireAdmin(req)
        const body = parseJsonBody<{ name: string; email: string; avatarUrl?: string; isOrgAdmin?: boolean }>(req.rawBody)
        return json(201, await admin.addOrganizationContributor(parseOrgId(adminContMatch[1]), body))
      }
      const adminExportMatch = path.match(/^\/api\/v1\/admin\/organizations\/(\d+)\/export$/)
      if (adminExportMatch && method === 'GET') {
        await requireAdmin(req)
        return json(200, await exporter.exportOrganization(parseOrgId(adminExportMatch[1])))
      }

      // License & org invite management (member)
      if (path === '/api/v1/organizations/license' && method === 'GET') {
        const m = await requireMember(req)
        return json(200, await license.getLicenseStatus(m.tenantId))
      }
      if (path === '/api/v1/organizations/license/activate' && method === 'POST') {
        const m = await requireMember(req, { allowWithoutLicense: true })
        const body = parseJsonBody<{ key: string }>(req.rawBody)
        return json(200, await license.activateOrganizationLicense(m.tenantId, m.contributorId, body.key))
      }
      if (path === '/api/v1/organizations/invite') {
        const m = await requireMember(req)
        if (method === 'GET') return json(200, await organizations.getInviteLink(m.tenantId, m.contributorId))
        if (method === 'POST') return json(200, await organizations.createInviteLink(m.tenantId, m.contributorId))
        if (method === 'DELETE') {
          await organizations.revokeInviteLink(m.tenantId, m.contributorId)
          return noContent()
        }
      }

      // Contributors
      if (path === '/api/v1/contributors/me' && method === 'GET') {
        const m = await requireMember(req)
        const org = await store.organizations.findById(m.tenantId)
        return json(200, { ...toContributorResponse(m.contributor), organizationName: org?.name })
      }
      if (path === '/api/v1/contributors') {
        const m = await requireMember(req)
        if (method === 'GET') return json(200, await contributors.listContributors(m.tenantId, { name: query.name }, parsePage(query)))
        if (method === 'POST') {
          const body = parseJsonBody<{ name: string; email?: string; avatarUrl?: string }>(req.rawBody)
          return json(201, await contributors.createContributor(m.tenantId, body))
        }
      }
      const contAdminMatch = path.match(/^\/api\/v1\/contributors\/([^/]+)\/org-admin$/)
      if (contAdminMatch && method === 'PUT') {
        const m = await requireMember(req)
        const body = parseJsonBody<{ isOrgAdmin: boolean }>(req.rawBody)
        return json(200, await contributors.setOrgAdmin(m.tenantId, m.contributorId, decodeURIComponent(contAdminMatch[1]), body.isOrgAdmin))
      }
      const contPlaylistsMatch = path.match(/^\/api\/v1\/contributors\/([^/]+)\/playlists$/)
      if (contPlaylistsMatch && method === 'GET') {
        const m = await requireMember(req)
        return json(200, await orgasm.findPlaylistsByContributor(m.tenantId, decodeURIComponent(contPlaylistsMatch[1]), parsePage(query)))
      }
      const contContributedMatch = path.match(/^\/api\/v1\/contributors\/([^/]+)\/contributed-playlists$/)
      if (contContributedMatch && method === 'GET') {
        const m = await requireMember(req)
        return json(
          200,
          await orgasm.findPlaylistsContributedByContributor(m.tenantId, decodeURIComponent(contContributedMatch[1]), parsePage(query)),
        )
      }
      const contIdMatch = path.match(/^\/api\/v1\/contributors\/([^/]+)$/)
      if (contIdMatch) {
        const m = await requireMember(req)
        const id = decodeURIComponent(contIdMatch[1])
        if (method === 'GET') {
          const c = await contributors.getContributorById(m.tenantId, id)
          if (!c) throw new NotFoundError(`Contributor not found: ${id}`)
          return json(200, c)
        }
        if (method === 'PUT') {
          const body = parseJsonBody<{ name: string; email?: string; avatarUrl?: string }>(req.rawBody)
          return json(200, await contributors.updateContributor(m.tenantId, id, body))
        }
        if (method === 'DELETE') {
          await contributors.deleteContributor(m.tenantId, id)
          return noContent()
        }
      }

      // Songs
      if (path === '/api/v1/songs/search' && method === 'GET') {
        await requireMember(req)
        const limit = query.limit !== undefined ? Number(query.limit) : undefined
        return json(200, await songSearch.searchSongs(query.q, limit))
      }
      if (path === '/api/v1/songs') {
        const m = await requireMember(req)
        if (method === 'GET') return json(200, await songs.listSongs(m.tenantId, { name: query.name }, parsePage(query)))
        if (method === 'POST') {
          const body = parseJsonBody<{ artist: string; name: string; album?: string; releaseYear?: number; url?: string }>(req.rawBody)
          return json(201, await songs.createSong(m.tenantId, body))
        }
      }
      const songNomsMatch = path.match(/^\/api\/v1\/songs\/([^/]+)\/nominations$/)
      if (songNomsMatch && method === 'GET') {
        const m = await requireMember(req)
        return json(200, await orgasm.findNominationsBySong(m.tenantId, decodeURIComponent(songNomsMatch[1])))
      }
      const songIdMatch = path.match(/^\/api\/v1\/songs\/([^/]+)$/)
      if (songIdMatch) {
        const m = await requireMember(req)
        const id = decodeURIComponent(songIdMatch[1])
        if (method === 'GET') {
          const s = await songs.getSongById(m.tenantId, id)
          if (!s) throw new NotFoundError(`Song not found: ${id}`)
          return json(200, s)
        }
        if (method === 'PUT') {
          const body = parseJsonBody<{ artist: string; name: string; album?: string; releaseYear?: number; url?: string }>(req.rawBody)
          return json(200, await songs.updateSong(m.tenantId, id, body))
        }
        if (method === 'DELETE') {
          await songs.deleteSong(m.tenantId, id)
          return noContent()
        }
      }

      // Playlists & Orgasm workflow
      if (path === '/api/v1/playlists') {
        const m = await requireMember(req)
        if (method === 'GET') return json(200, await playlists.listPlaylists(m.tenantId, { name: query.name }, parsePage(query)))
        if (method === 'POST') {
          const body = parseJsonBody<{ name: string; description?: string; ratingType?: 'LINEAR' | 'FIBONACCI' | 'BEST_SONG'; maxNominationsPerContributor?: number }>(req.rawBody)
          return json(201, await playlists.createPlaylist(m.tenantId, body))
        }
      }
      const plActionMatch = path.match(/^\/api\/v1\/playlists\/([^/]+)\/(open|nominations|start-guessing|submit-guesses|guesses|submit-ratings|ratings|publish|spotify-export)$/)
      if (plActionMatch) {
        const m = await requireMember(req)
        const id = decodeURIComponent(plActionMatch[1])
        const action = plActionMatch[2]
        if (action === 'open' && method === 'POST') {
          const body = parseJsonBody<{ deadline: string }>(req.rawBody)
          return json(200, await orgasm.openPlaylist(m.tenantId, id, m.contributorId, body))
        }
        if (action === 'nominations' && method === 'GET') {
          return json(200, await orgasm.findNominations(m.tenantId, id, parsePage(query)))
        }
        if (action === 'nominations' && method === 'POST') {
          const body = parseJsonBody<{ songId: string }>(req.rawBody)
          return json(201, await orgasm.nominateSong(m.tenantId, id, m.contributorId, body))
        }
        if (action === 'start-guessing' && method === 'POST') {
          return json(200, await orgasm.startGuessing(m.tenantId, id, m.contributorId))
        }
        if (action === 'submit-guesses' && method === 'POST') {
          const body = parseJsonBody<{ guesses?: { nominationId: string; guessedContributorId: string }[] }>(req.rawBody)
          await orgasm.submitGuesses(m.tenantId, id, m.contributorId, body)
          return noContent()
        }
        if (action === 'guesses' && method === 'GET') {
          return json(200, await orgasm.getGuesses(id))
        }
        if (action === 'submit-ratings' && method === 'POST') {
          const body = parseJsonBody<{ ratings: { nominationId: string; points: number }[] }>(req.rawBody)
          await orgasm.submitRatings(m.tenantId, id, m.contributorId, body)
          return noContent()
        }
        if (action === 'ratings' && method === 'GET') {
          return json(200, await orgasm.getSongRatings(m.tenantId, id))
        }
        if (action === 'publish' && method === 'POST') {
          return json(200, await orgasm.publishPlaylist(m.tenantId, id, m.contributorId))
        }
        if (action === 'spotify-export' && method === 'POST') {
          return json(200, await spotify.exportPlaylist(m.tenantId, id, m.contributorId))
        }
      }
      const plIdMatch = path.match(/^\/api\/v1\/playlists\/([^/]+)$/)
      if (plIdMatch) {
        const m = await requireMember(req)
        const id = decodeURIComponent(plIdMatch[1])
        if (method === 'GET') {
          const p = await playlists.getPlaylistById(m.tenantId, id)
          if (!p) throw new NotFoundError(`Playlist not found: ${id}`)
          return json(200, p)
        }
        if (method === 'PUT') {
          const body = parseJsonBody<{ name: string; description?: string; deadline?: string; guessingDeadline?: string; maxNominationsPerContributor?: number }>(req.rawBody)
          return json(200, await playlists.updatePlaylist(m.tenantId, id, m.contributorId, body))
        }
        if (method === 'DELETE') {
          await playlists.deletePlaylist(m.tenantId, id)
          return noContent()
        }
      }

      // Nominations
      const nomReviewMatch = path.match(/^\/api\/v1\/nominations\/([^/]+)\/(approve|decline)$/)
      if (nomReviewMatch && method === 'PUT') {
        const m = await requireMember(req)
        const id = decodeURIComponent(nomReviewMatch[1])
        return json(
          200,
          nomReviewMatch[2] === 'approve'
            ? await orgasm.approveNomination(m.tenantId, id, m.contributorId)
            : await orgasm.declineNomination(m.tenantId, id, m.contributorId),
        )
      }

      // Rankings
      if (path === '/api/v1/rankings' && method === 'GET') {
        const m = await requireMember(req)
        return json(200, await orgasm.getRankings(m.tenantId))
      }

      // Spotify OAuth
      if (path === '/api/v1/spotify/connect' && method === 'GET') {
        await requireMember(req)
        return json(200, await spotify.getAuthorizeUrl(query.playlistId))
      }
      if (path === '/api/v1/spotify/status' && method === 'GET') {
        const m = await requireMember(req)
        return json(200, await spotify.getConnectionStatus(m.tenantId, m.contributorId))
      }
      if (path === '/api/v1/spotify/callback' && method === 'POST') {
        const m = await requireMember(req)
        const body = parseJsonBody<{ code: string; state: string }>(req.rawBody)
        return json(200, await spotify.handleCallback(m.tenantId, m.contributorId, body.code, body.state))
      }

      return json(404, { error: 'not_found', message: 'Not Found' })
    } catch (err) {
      return mapError(err)
    }
  }
}
