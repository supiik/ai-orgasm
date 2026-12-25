import { randomUUID } from 'node:crypto'
import { NotFoundError } from '../lib/errors.ts'
import type { OrganizationItem, Store } from '../repositories/store.ts'
import type { ContributorService } from './contributor.ts'

export interface OrganizationResponse {
  id: number
  slug: string
  name: string
}

export interface InviteLinkResponse {
  inviteToken: string | null
}

function toOrganizationResponse(item: OrganizationItem): OrganizationResponse {
  return { id: item.id, slug: item.slug, name: item.name }
}

export function makeOrganizationService(store: Store, contributors: ContributorService) {
  async function requireOwnOrganization(tenantId: number): Promise<OrganizationItem> {
    const org = await store.organizations.findById(tenantId)
    if (!org) throw new NotFoundError(`Organization not found: ${tenantId}`)
    return org
  }

  return {
    async listOrganizations(): Promise<OrganizationResponse[]> {
      const items = await store.organizations.findAll()
      return items.map(toOrganizationResponse)
    },
    async getOrganizationByInviteToken(inviteToken: string): Promise<OrganizationResponse> {
      const org = await store.organizations.findByInviteToken(inviteToken)
      if (!org) throw new NotFoundError('Invalid or expired invite link')
      return toOrganizationResponse(org)
    },
    async getInviteLink(tenantId: number, actingContributorId: bigint): Promise<InviteLinkResponse> {
      await contributors.requireOrgAdmin(tenantId, actingContributorId)
      const org = await requireOwnOrganization(tenantId)
      return { inviteToken: org.inviteToken ?? null }
    },
    async createInviteLink(tenantId: number, actingContributorId: bigint): Promise<InviteLinkResponse> {
      await contributors.requireOrgAdmin(tenantId, actingContributorId)
      const org = await requireOwnOrganization(tenantId)
      org.inviteToken = randomUUID().replace(/-/g, '')
      await store.organizations.save(org)
      return { inviteToken: org.inviteToken }
    },
    async revokeInviteLink(tenantId: number, actingContributorId: bigint): Promise<void> {
      await contributors.requireOrgAdmin(tenantId, actingContributorId)
      const org = await requireOwnOrganization(tenantId)
      delete org.inviteToken
      await store.organizations.save(org)
    },
  }
}
