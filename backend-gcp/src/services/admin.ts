import { ConflictError, NotFoundError, ValidationError } from '../lib/errors.ts'
import { generateId } from '../lib/idGenerator.ts'
import type { IdentityDirectory } from '../ports.ts'
import type { ContributorItem, OrganizationItem, Store } from '../repositories/store.ts'
import { toContributorResponse, type ContributorResponse } from './contributor.ts'
import { assertEmailAllowed } from './registration.ts'

export interface AdminOrganizationResponse {
  id: number
  slug: string
  name: string
  allowedDomain?: string
}

export interface CreateOrganizationRequest {
  slug: string
  name: string
  allowedDomain?: string
}

export interface UpdateOrganizationRequest {
  name: string
  allowedDomain?: string
}

export interface AdminContributorResponse extends ContributorResponse {
  linked: boolean
}

export interface AddOrganizationContributorRequest {
  name: string
  email: string
  avatarUrl?: string
  isOrgAdmin?: boolean
}

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const DOMAIN_PATTERN = /^[a-z0-9]+(?:[-.][a-z0-9]+)*\.[a-z]{2,}$/
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_ID_RETRIES = 3

const toAdminOrganizationResponse = (item: OrganizationItem): AdminOrganizationResponse => ({
  id: item.id,
  slug: item.slug,
  name: item.name,
  allowedDomain: item.allowedDomain,
})

const toAdminContributorResponse = (item: ContributorItem): AdminContributorResponse => ({
  ...toContributorResponse(item),
  linked: Boolean(item.cognitoSub),
})

function normalizeAllowedDomain(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim().replace(/^@/, '').toLowerCase()
  if (!trimmed) return undefined
  if (!DOMAIN_PATTERN.test(trimmed)) {
    throw new ValidationError(['allowedDomain: must be a domain name such as example.com'])
  }
  return trimmed
}

export function makeAdminService(store: Store, directory: IdentityDirectory) {
  async function requireOrganization(id: number): Promise<OrganizationItem> {
    const org = Number.isInteger(id) && id > 0 ? await store.organizations.findById(id) : undefined
    if (!org) throw new NotFoundError(`Organization not found: ${id}`)
    return org
  }

  return {
    requireOrganization,
    async listOrganizationsForAdmin(): Promise<AdminOrganizationResponse[]> {
      const items = await store.organizations.findAll()
      return items.sort((a, b) => a.id - b.id).map(toAdminOrganizationResponse)
    },

    async createOrganization(request: CreateOrganizationRequest): Promise<AdminOrganizationResponse> {
      const slug = request.slug.trim().toLowerCase()
      const name = request.name.trim()
      if (!SLUG_PATTERN.test(slug)) {
        throw new ValidationError(['slug: lowercase letters, digits and single hyphens only (e.g. my-org)'])
      }
      const allowedDomain = normalizeAllowedDomain(request.allowedDomain)
      if (await store.organizations.findBySlug(slug)) {
        throw new ConflictError(`Organization slug already in use: ${slug}`)
      }

      for (let attempt = 0; attempt < MAX_ID_RETRIES; attempt++) {
        const existing = await store.organizations.findAll()
        const id = existing.reduce((max, o) => Math.max(max, o.id), 0) + 1
        const item: OrganizationItem = { id, slug, name, allowedDomain }
        if (await store.organizations.insert(item)) return toAdminOrganizationResponse(item)
      }
      throw new ConflictError('Could not allocate an organization id; please retry')
    },

    async updateOrganization(id: number, request: UpdateOrganizationRequest): Promise<AdminOrganizationResponse> {
      const org = await requireOrganization(id)
      org.name = request.name.trim()
      if (request.allowedDomain !== undefined) {
        const normalized = normalizeAllowedDomain(request.allowedDomain)
        if (normalized === undefined) delete org.allowedDomain
        else org.allowedDomain = normalized
      }
      return toAdminOrganizationResponse(await store.organizations.save(org))
    },

    async listOrganizationContributors(orgId: number): Promise<AdminContributorResponse[]> {
      await requireOrganization(orgId)
      const items = await store.contributors.findAllByTenant(orgId)
      return items.filter((c) => !c.deletedAt).map(toAdminContributorResponse)
    },

    async addOrganizationContributor(orgId: number, request: AddOrganizationContributorRequest): Promise<AdminContributorResponse> {
      const org = await requireOrganization(orgId)
      const name = request.name.trim()
      const email = request.email.trim().toLowerCase()
      if (!EMAIL_PATTERN.test(email)) throw new ValidationError(['email: must be a valid email address'])
      assertEmailAllowed(org, email)

      const existing = await store.contributors.findByEmail(orgId, email)
      if (existing && !existing.deletedAt) {
        throw new ConflictError(`A contributor with email ${email} already exists in this organization`)
      }

      const sub = await directory.findSubByEmail(email)
      if (sub) {
        const linkedElsewhere = await store.contributors.findByCognitoSub(sub)
        if (linkedElsewhere && !linkedElsewhere.deletedAt) {
          throw new ConflictError('That account is already linked to a contributor')
        }
      }

      const id = generateId()
      const now = new Date().toISOString()
      const item = await store.contributors.save({
        pk: `${orgId}#CONTRIBUTOR`,
        sk: id.toString(),
        id,
        tenantId: orgId,
        name,
        email,
        avatarUrl: request.avatarUrl?.trim() || undefined,
        cognitoSub: sub,
        orgAdmin: request.isOrgAdmin ? true : undefined,
        createdAt: now,
        updatedAt: now,
      })
      return toAdminContributorResponse(item)
    },
  }
}

export type AdminService = ReturnType<typeof makeAdminService>
