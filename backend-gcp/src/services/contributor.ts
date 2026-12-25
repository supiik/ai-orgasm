import { ForbiddenError, NotFoundError } from '../lib/errors.ts'
import { formatId, generateId, parseId } from '../lib/idGenerator.ts'
import type { ContributorItem, Store } from '../repositories/store.ts'
import type { LicenseService } from './license.ts'

export interface PageRequest {
  page: number
  size: number
}

export interface CreateContributorRequest {
  name: string
  email?: string
  avatarUrl?: string
}

export type UpdateContributorRequest = CreateContributorRequest

export interface ContributorResponse {
  id: string
  name: string
  email?: string
  avatarUrl?: string
  version?: number
  createdAt: string
  updatedAt: string
  organizationName?: string
  isOrgAdmin: boolean
}

export function toContributorResponse(item: ContributorItem): ContributorResponse {
  return {
    id: formatId('cont', item.id),
    name: item.name,
    email: item.email,
    avatarUrl: item.avatarUrl,
    version: item.version,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    isOrgAdmin: item.orgAdmin ?? false,
  }
}

export function makeContributorService(store: Store, license: LicenseService) {
  async function requireContributorItem(tenantId: number, id: string): Promise<ContributorItem> {
    const item = await store.contributors.findById(tenantId, parseId(id))
    if (!item || item.deletedAt) throw new NotFoundError(`Contributor not found: ${id}`)
    return item
  }

  async function requireOrgAdmin(tenantId: number, contributorId: bigint): Promise<void> {
    const item = await store.contributors.findById(tenantId, contributorId)
    if (!item?.orgAdmin) throw new ForbiddenError('Only an organization admin can do this')
  }

  async function createContributor(tenantId: number, request: CreateContributorRequest): Promise<ContributorResponse> {
    await license.assertMemberCapacity(tenantId)
    const id = generateId()
    const now = new Date().toISOString()
    const item: ContributorItem = {
      pk: `${tenantId}#CONTRIBUTOR`,
      sk: id.toString(),
      id,
      tenantId,
      name: request.name,
      email: request.email,
      avatarUrl: request.avatarUrl,
      createdAt: now,
      updatedAt: now,
    }
    return toContributorResponse(await store.contributors.save(item))
  }

  async function getContributorById(tenantId: number, id: string): Promise<ContributorResponse | undefined> {
    const item = await store.contributors.findById(tenantId, parseId(id))
    return item && !item.deletedAt ? toContributorResponse(item) : undefined
  }

  async function listContributors(
    tenantId: number,
    filter: { name?: string },
    page: PageRequest | undefined,
  ): Promise<{ content: ContributorResponse[]; totalElements: number }> {
    const needle = filter.name?.trim().toLowerCase()
    const all = (await store.contributors.findAllByTenant(tenantId))
      .filter((item) => !item.deletedAt)
      .filter((item) => !needle || item.name?.toLowerCase().includes(needle))

    const paged = page ? all.slice(page.page * page.size, page.page * page.size + page.size) : all
    return { content: paged.map(toContributorResponse), totalElements: all.length }
  }

  async function updateContributor(tenantId: number, id: string, request: UpdateContributorRequest): Promise<ContributorResponse> {
    const existing = await requireContributorItem(tenantId, id)
    existing.name = request.name
    if (request.email !== undefined) existing.email = request.email
    if (request.avatarUrl !== undefined) existing.avatarUrl = request.avatarUrl
    existing.updatedAt = new Date().toISOString()
    return toContributorResponse(await store.contributors.save(existing))
  }

  async function setOrgAdmin(
    tenantId: number,
    actingContributorId: bigint,
    targetId: string,
    isOrgAdmin: boolean,
  ): Promise<ContributorResponse> {
    await requireOrgAdmin(tenantId, actingContributorId)
    const target = await requireContributorItem(tenantId, targetId)
    target.orgAdmin = isOrgAdmin
    target.updatedAt = new Date().toISOString()
    return toContributorResponse(await store.contributors.save(target))
  }

  async function deleteContributor(tenantId: number, id: string): Promise<void> {
    const existing = await requireContributorItem(tenantId, id)
    existing.deletedAt = new Date().toISOString()
    await store.contributors.save(existing)
  }

  return {
    requireContributorItem,
    requireOrgAdmin,
    createContributor,
    getContributorById,
    listContributors,
    updateContributor,
    setOrgAdmin,
    deleteContributor,
  }
}

export type ContributorService = ReturnType<typeof makeContributorService>
