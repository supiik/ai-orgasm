// Firebase Identity Platform ID token verification for orgasm.
import type { DecodedIdToken, TenantAwareAuth } from 'firebase-admin/auth'

export interface VerifiedClaims {
  sub: string
  email?: string
  groups: string[]
}

export type VerifyUserToken = (token: string) => Promise<VerifiedClaims | null>

export function userVerifier(
  auth: Pick<TenantAwareAuth, 'verifyIdToken'>,
  expectedTenant: string,
): VerifyUserToken {
  return async (token) => {
    try {
      const decoded: DecodedIdToken = await auth.verifyIdToken(token, true)
      if (decoded.firebase?.tenant !== expectedTenant) return null
      const rawGroups = (decoded as Record<string, unknown>).groups
      const groups = Array.isArray(rawGroups)
        ? rawGroups.filter((g): g is string => typeof g === 'string')
        : []
      return {
        sub: decoded.uid,
        email: decoded.email_verified === true && typeof decoded.email === 'string' ? decoded.email : undefined,
        groups,
      }
    } catch {
      return null
    }
  }
}
