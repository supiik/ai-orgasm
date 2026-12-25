// Identity Platform directory adapter for looking up user UID by email.
import type { TenantAwareAuth } from 'firebase-admin/auth'
import type { IdentityDirectory } from '../ports.ts'

export function identityDirectory(auth: Pick<TenantAwareAuth, 'getUserByEmail'>): IdentityDirectory {
  return {
    async findSubByEmail(email) {
      try {
        const user = await auth.getUserByEmail(email)
        return user.uid
      } catch (e) {
        const code = (e as { code?: string })?.code
        if (code === 'auth/user-not-found') return undefined
        throw e
      }
    },
  }
}
