import { ConflictError, NotFoundError, SuspendedError, ValidationError } from '../lib/errors.ts'
import { generateId } from '../lib/idGenerator.ts'
import type { ContributorItem, OrganizationItem, Store } from '../repositories/store.ts'
import { toContributorResponse, type ContributorResponse } from './contributor.ts'
import type { LicenseService } from './license.ts'

export interface LinkContributorRequest {
  organizationSlug?: string
  inviteToken?: string
  name: string
  avatarUrl?: string
}

export function assertEmailAllowed(org: OrganizationItem, email: string | undefined): void {
  if (!org.allowedDomain) return
  if (!email) {
    throw new ValidationError([`Email required: organization "${org.slug}" only accepts @${org.allowedDomain} addresses`])
  }
  const domain = email.slice(email.lastIndexOf('@') + 1)
  if (domain.toLowerCase() !== org.allowedDomain.toLowerCase()) {
    throw new ValidationError([`Email domain does not match organization "${org.slug}"'s allowed domain (@${org.allowedDomain})`])
  }
}

export function makeRegistrationService(store: Store, license: LicenseService) {
  async function resolveOrganization(request: { organizationSlug?: string; inviteToken?: string }): Promise<OrganizationItem> {
    if (request.inviteToken) {
      const org = await store.organizations.findByInviteToken(request.inviteToken)
      if (!org) throw new NotFoundError('Invalid or expired invite link')
      return org
    }
    if (!request.organizationSlug) {
      throw new ValidationError(['Either organizationSlug or inviteToken is required'])
    }
    const org = await store.organizations.findBySlug(request.organizationSlug)
    if (!org) throw new NotFoundError(`Organization not found: ${request.organizationSlug}`)
    return org
  }

  async function linkContributor(
    request: LinkContributorRequest,
    sub: string,
    email: string,
  ): Promise<ContributorResponse> {
    const org = await resolveOrganization(request)
    assertEmailAllowed(org, email)
    if (org.suspendedAt) throw new SuspendedError()

    const existing = await store.contributors.findByEmail(org.id, email)
    let item: ContributorItem
    if (existing) {
      if (existing.cognitoSub && existing.cognitoSub !== sub) {
        throw new ConflictError('Contributor is already linked to a different account')
      }
      existing.cognitoSub = sub
      existing.updatedAt = new Date().toISOString()
      item = await store.contributors.save(existing)
    } else {
      await license.assertMemberCapacity(org.id)
      const id = generateId()
      const now = new Date().toISOString()
      item = await store.contributors.save({
        pk: `${org.id}#CONTRIBUTOR`,
        sk: id.toString(),
        id,
        tenantId: org.id,
        name: request.name,
        email,
        avatarUrl: request.avatarUrl,
        cognitoSub: sub,
        createdAt: now,
        updatedAt: now,
      })
    }
    return { ...toContributorResponse(item), organizationName: org.name }
  }

  return { linkContributor }
}
