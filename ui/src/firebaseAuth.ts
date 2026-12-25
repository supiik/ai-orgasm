import { makeFirebaseLogin } from '@supiik/pico-security/identity-firebase'
import type { IdentityState } from '@supiik/pico-security/identity'

let controller: ReturnType<typeof makeFirebaseLogin> | null = null

export function getIdentity() {
  if (controller) return controller
  const apiKey = import.meta.env.VITE_IDENTITY_API_KEY as string | undefined
  if (!apiKey) throw new Error('Missing VITE_IDENTITY_API_KEY')
  const projectId = (import.meta.env.VITE_GCP_PROJECT_ID as string | undefined) || 'sk-pico-ys83-orgasm-test'
  const tenantId = (import.meta.env.VITE_USER_TENANT as string | undefined) || 'Users-oum0c'
  controller = makeFirebaseLogin({
    apiKey,
    authDomain: `${projectId}.firebaseapp.com`,
    projectId,
    tenantId,
    allowedGroups: ['*'],
  })
  return controller
}

export function getIdentityState(): IdentityState {
  return getIdentity().state()
}

export async function getFirebaseIdToken(): Promise<string> {
  return (await getIdentity().freshToken()) ?? ''
}
