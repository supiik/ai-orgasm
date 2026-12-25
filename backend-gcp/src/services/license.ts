import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../lib/errors.ts'
import type { LicenseItem, Store } from '../repositories/store.ts'

export const GRACE_DAYS = 14
export const LICENSE_PREFIX = 'ORG'
export const LICENSE_KEY = /^ORG(-[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{4}){3}$/

export function normLicenseKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const c = raw.toUpperCase().replace(/[^0-9A-Z]/g, '')
  if (!c.startsWith(LICENSE_PREFIX) || c.length !== LICENSE_PREFIX.length + 12) return null
  const b = c.slice(LICENSE_PREFIX.length)
  const key = `${LICENSE_PREFIX}-${b.slice(0, 4)}-${b.slice(4, 8)}-${b.slice(8)}`
  return LICENSE_KEY.test(key) ? key : null
}

export type LicenseState = 'active' | 'grace' | 'expired' | 'none'

export interface LicenseStatusResponse {
  state: LicenseState
  enforced: boolean
  validUntil?: string
  graceUntil?: string
  maxMembers?: number
  members: number
}

export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function licenseState(lic: LicenseItem | undefined, day: string): LicenseState {
  if (!lic) return 'none'
  if (day <= lic.validUntil) return 'active'
  if (day <= addDays(lic.validUntil, GRACE_DAYS)) return 'grace'
  return 'expired'
}

export function makeLicenseService(store: Store, isEnforced: () => boolean) {
  const today = () => new Date().toISOString().slice(0, 10)
  const currentLicense = async (orgId: number) => (await store.licenses.findByOrganization(orgId))[0]
  const liveMembers = async (tenantId: number) =>
    (await store.contributors.findAllByTenant(tenantId)).filter((c) => !c.deletedAt).length

  async function getLicenseStatus(tenantId: number): Promise<LicenseStatusResponse> {
    const [lic, members] = await Promise.all([currentLicense(tenantId), liveMembers(tenantId)])
    const state = licenseState(lic, today())
    return {
      state,
      enforced: isEnforced(),
      validUntil: lic?.validUntil,
      graceUntil: lic && state !== 'active' ? addDays(lic.validUntil, GRACE_DAYS) : undefined,
      maxMembers: lic?.maxMembers,
      members,
    }
  }

  async function assertWritable(tenantId: number): Promise<void> {
    if (!isEnforced()) return
    const state = licenseState(await currentLicense(tenantId), today())
    if (state === 'none') {
      throw new ForbiddenError('The organization has no licence — an org admin can activate one in organization settings')
    }
    if (state === 'expired') {
      throw new ForbiddenError('The organization licence has expired — read-only until a new licence is activated')
    }
  }

  async function assertMemberCapacity(tenantId: number): Promise<void> {
    if (!isEnforced()) return
    const [lic, members] = await Promise.all([currentLicense(tenantId), liveMembers(tenantId)])
    const state = licenseState(lic, today())
    if (!lic || state === 'none' || state === 'expired') {
      throw new ForbiddenError('The organization has no valid licence')
    }
    if (members >= lic.maxMembers) {
      throw new ConflictError(`The organization licence allows at most ${lic.maxMembers} members`)
    }
  }

  async function activateOrganizationLicense(tenantId: number, actorId: bigint, rawKey: string): Promise<LicenseStatusResponse> {
    const actor = await store.contributors.findById(tenantId, actorId)
    if (!actor?.orgAdmin) throw new ForbiddenError('Only an organization admin can activate a licence')
    const key = normLicenseKey(rawKey)
    if (!key) throw new ValidationError(['key: format ORG-XXXX-XXXX-XXXX'])
    const lic = await store.licenses.findByKey(key)
    if (!lic) throw new NotFoundError('Licence key not found')
    if (lic.organizationId !== undefined) {
      throw new ConflictError(
        lic.organizationId === tenantId
          ? 'This licence is already active for your organization'
          : 'This licence key has already been used',
      )
    }
    if (!(await store.licenses.activate(lic, tenantId, new Date().toISOString()))) {
      throw new ConflictError('This licence key has already been used')
    }
    return getLicenseStatus(tenantId)
  }

  return { getLicenseStatus, assertWritable, assertMemberCapacity, activateOrganizationLicense }
}

export type LicenseService = ReturnType<typeof makeLicenseService>
