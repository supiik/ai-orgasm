import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { localWrapper, makeVault, memoryDekStore } from '@supiik/pico-security/crypto'

const stored = new Map<string, Record<string, unknown>>()
vi.mock('./repositories/base', async (orig) => {
  const real = await orig<typeof import('./repositories/base')>()
  return {
    ...real,
    getItem: vi.fn(async (_t: string, pk: string, sk: string) => stored.get(`${pk}|${sk}`)),
    queryByPartitionKey: vi.fn(async (_t: string, pk: string) => [...stored.entries()].filter(([k]) => k.startsWith(`${pk}|`)).map(([, v]) => v)),
    queryIndex: vi.fn(async (_t: string, _i: string, _c: string, v: Record<string, unknown>) => [...stored.values()].filter((x) => x.cognitoSub === v[':sub'])),
    saveItem: vi.fn(async (_t: string, item: Record<string, unknown>) => {
      const w: Record<string, unknown> = { ...item, version: ((item.version as number) ?? 0) + 1 }
      stored.set(`${w.pk}|${w.sk}`, w)
      return w
    }),
  }
})

const { setVault } = await import('./pii')
const repo = await import('./repositories/contributor')

const root = crypto.getRandomValues(new Uint8Array(32))
const deks = memoryDekStore()
const vaultFor = (app: string) => makeVault({ app, wrapper: localWrapper(root), store: deks })

const alice = {
  ...repo.contributorKey(1, 42n), id: 42n, tenantId: 1, name: 'Alice', email: 'alice@example.com', cognitoSub: 'sub-a',
  spotify: { spotifyUserId: 'sp', accessToken: 'AT', refreshToken: 'RT', expiresAt: '2026-12-01T00:00:00Z' },
  createdAt: '2026-11-28T00:00:00Z', updatedAt: '2026-11-28T00:00:00Z',
}

describe('contributor personal data', () => {
  beforeEach(() => { stored.clear(); setVault(vaultFor('orgasm')) })
  afterEach(() => setVault(undefined))

  it('stores name, email and Spotify tokens sealed; reads them back plain', async () => {
    const saved = await repo.saveContributor(alice)
    expect(saved).toMatchObject({ name: 'Alice', version: 1 })
    const raw = stored.get('1#CONTRIBUTOR|42')!
    expect(raw.name).toBeUndefined()
    expect(raw.email).toBeUndefined()
    expect(raw.spotify).toBeUndefined()
    expect(raw.cognitoSub).toBe('sub-a')
    const text = JSON.stringify(raw, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))
    expect(text).not.toContain('Alice')
    expect(text).not.toContain('"RT"')
    expect(await repo.findContributorById(1, 42n)).toMatchObject({ name: 'Alice', email: 'alice@example.com', spotify: { refreshToken: 'RT' } })
    expect(await repo.findContributorByCognitoSub('sub-a')).toMatchObject({ name: 'Alice' })
    expect(await repo.findContributorByEmail(1, 'ALICE@example.com')).toMatchObject({ id: 42n })
    expect(deks.data.has('org#1')).toBe(true)
  })

  it('orgasm-admin reads with its own copy of the organization key', async () => {
    await repo.saveContributor(alice)
    setVault(vaultFor('orgasm-admin'))
    expect((await repo.findAllContributorsByTenant(1))[0]).toMatchObject({ name: 'Alice' })
  })

  it('old plain records still read; encryption off = stored as before', async () => {
    stored.set('1#CONTRIBUTOR|7', { ...repo.contributorKey(1, 7n), id: 7n, tenantId: 1, name: 'Old', version: 1 })
    expect(await repo.findContributorById(1, 7n)).toMatchObject({ name: 'Old' })
    setVault(null)
    await repo.saveContributor(alice)
    expect(stored.get('1#CONTRIBUTOR|42')!.name).toBe('Alice')
  })

  it('deleted organization key = empty name, no error', async () => {
    await repo.saveContributor(alice)
    deks.data.delete('org#1')
    setVault(vaultFor('orgasm'))
    expect(await repo.findContributorById(1, 42n)).toMatchObject({ id: 42n, name: '' })
  })
})
