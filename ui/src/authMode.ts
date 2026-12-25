export type AuthMode = 'mock' | 'keycloak' | 'cognito' | 'firebase'

const raw = import.meta.env.VITE_AUTH_MODE as AuthMode | undefined
export const authMode: AuthMode =
  raw ?? (import.meta.env.VITE_MOCK === 'true' ? 'mock' : import.meta.env.VITE_IDENTITY_API_KEY ? 'firebase' : 'keycloak')
