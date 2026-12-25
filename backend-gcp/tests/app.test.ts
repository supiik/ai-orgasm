import { describe, expect, it } from 'vitest'
import { ADMIN_GROUP, makeApp } from '../src/app.ts'
import { userVerifier, type VerifiedClaims } from '../src/gcp/verify.ts'
import { memoryDocumentDb } from '../src/lib/inMemoryDb.ts'

function setup() {
  const db = memoryDocumentDb()
  const app = makeApp(
    {
      db,
      secrets: { get: async () => null },
      directory: { findSubByEmail: async () => undefined },
      vault: null,
    },
    { spotifyPrefix: '/orgasm/test', licenseEnforcement: false },
  )

  const call = (
    method: string,
    path: string,
    claims: VerifiedClaims | null = null,
    body?: unknown,
    query: Record<string, string> = {},
  ) =>
    app({
      method,
      path,
      query,
      headers: {},
      rawBody: body === undefined ? null : JSON.stringify(body),
      claims,
    })

  return { call }
}

describe('orgasm backend-gcp app', () => {
  it('returns 200 on health endpoints without auth', async () => {
    const { call } = setup()
    const res1 = await call('GET', '/api/health')
    expect(res1.statusCode).toBe(200)
    expect(JSON.parse(res1.body)).toEqual({ status: 'ok', service: 'orgasm' })

    const res2 = await call('GET', '/hello')
    expect(res2.statusCode).toBe(200)
  })

  it('rejects unauthenticated requests to protected endpoints', async () => {
    const { call } = setup()
    const res = await call('GET', '/api/v1/playlists')
    expect(res.statusCode).toBe(401)
  })

  it('enforces admin group on /api/v1/admin/* endpoints', async () => {
    const { call } = setup()
    const user: VerifiedClaims = { sub: 'u-1', email: 'user@example.com', groups: [] }
    const forbidden = await call('GET', '/api/v1/admin/organizations', user)
    expect(forbidden.statusCode).toBe(403)

    const admin: VerifiedClaims = { sub: 'a-1', email: 'admin@example.com', groups: [ADMIN_GROUP] }
    const created = await call('POST', '/api/v1/admin/organizations', admin, {
      slug: 'pico-org',
      name: 'Pico Org',
      allowedDomain: 'example.com',
    })
    expect(created.statusCode).toBe(201)
    expect(JSON.parse(created.body)).toMatchObject({ id: 1, slug: 'pico-org', name: 'Pico Org', allowedDomain: 'example.com' })
  })

  it('runs the full orgasm playlist lifecycle end-to-end', async () => {
    const { call } = setup()
    const admin: VerifiedClaims = { sub: 'a-1', email: 'admin@example.com', groups: [ADMIN_GROUP] }
    await call('POST', '/api/v1/admin/organizations', admin, { slug: 'acme', name: 'Acme' })

    const alice: VerifiedClaims = { sub: 'sub-alice', email: 'alice@acme.test', groups: [] }
    const bob: VerifiedClaims = { sub: 'sub-bob', email: 'bob@acme.test', groups: [] }

    const linkAlice = await call('POST', '/api/v1/link', alice, { organizationSlug: 'acme', name: 'Alice' })
    expect(linkAlice.statusCode).toBe(200)
    const aliceId = JSON.parse(linkAlice.body).id as string

    const linkBob = await call('POST', '/api/v1/link', bob, { organizationSlug: 'acme', name: 'Bob' })
    expect(linkBob.statusCode).toBe(200)
    const bobId = JSON.parse(linkBob.body).id as string

    const songRes = await call('POST', '/api/v1/songs', alice, { artist: 'Queen', name: 'Bohemian Rhapsody' })
    expect(songRes.statusCode).toBe(201)
    const songId = JSON.parse(songRes.body).id as string

    const plRes = await call('POST', '/api/v1/playlists', alice, { name: 'Friday Mix', ratingType: 'BEST_SONG' })
    expect(plRes.statusCode).toBe(201)
    const plId = JSON.parse(plRes.body).id as string

    const openRes = await call('POST', `/api/v1/playlists/${plId}/open`, alice, {
      deadline: new Date(Date.now() + 86_400_000).toISOString(),
    })
    expect(openRes.statusCode).toBe(200)
    expect(JSON.parse(openRes.body).status).toBe('OPEN')

    const nomRes = await call('POST', `/api/v1/playlists/${plId}/nominations`, bob, { songId })
    expect(nomRes.statusCode).toBe(201)
    const nomId = JSON.parse(nomRes.body).id as string

    const approveRes = await call('PUT', `/api/v1/nominations/${nomId}/approve`, alice)
    expect(approveRes.statusCode).toBe(200)
    expect(JSON.parse(approveRes.body).status).toBe('APPROVED')

    const guessPhase = await call('POST', `/api/v1/playlists/${plId}/start-guessing`, alice)
    expect(guessPhase.statusCode).toBe(200)
    expect(JSON.parse(guessPhase.body).status).toBe('GUESSING')

    const submitGuess = await call('POST', `/api/v1/playlists/${plId}/submit-guesses`, alice, {
      guesses: [{ nominationId: nomId, guessedContributorId: bobId }],
    })
    expect(submitGuess.statusCode).toBe(204)

    const pubRes = await call('POST', `/api/v1/playlists/${plId}/publish`, alice)
    expect(pubRes.statusCode).toBe(200)
    expect(JSON.parse(pubRes.body).status).toBe('PUBLISHED')

    const rankingsRes = await call('GET', '/api/v1/rankings', alice)
    expect(rankingsRes.statusCode).toBe(200)
    const rankings = JSON.parse(rankingsRes.body) as Array<{ contributorId: string; rankPosition: number; correctGuesses: number }>
    expect(rankings).toHaveLength(1)
    expect(rankings[0]).toMatchObject({ contributorId: aliceId, rankPosition: 1, correctGuesses: 1 })

    const rateRes = await call('POST', `/api/v1/playlists/${plId}/submit-ratings`, alice, {
      ratings: [{ nominationId: nomId, points: 1 }],
    })
    expect(rateRes.statusCode).toBe(204)

    const exportRes = await call('GET', '/api/v1/admin/organizations/1/export', admin)
    expect(exportRes.statusCode).toBe(200)
    expect(JSON.parse(exportRes.body).counts).toMatchObject({
      contributors: 2,
      songs: 1,
      playlists: 1,
      nominations: 1,
      guesses: 1,
      songRatings: 1,
      playlistRankings: 1,
    })
  })

  it('omits email from verified claims when email_verified is not true', async () => {
    const verify = userVerifier(
      {
        verifyIdToken: async () =>
          ({
            uid: 'u-1',
            email: 'victim@acme.test',
            email_verified: false,
            firebase: { tenant: 'users-1' },
          }) as never,
      },
      'users-1',
    )
    const claims = await verify('tok')
    expect(claims).toEqual({ sub: 'u-1', email: undefined, groups: [] })
  })
})
