import { initializeApp, getApps } from 'firebase/app'
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  initializeAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth'

let cachedAuth: Auth | null = null

export function getFirebaseAuth(): Auth {
  if (cachedAuth) return cachedAuth
  const apiKey = import.meta.env.VITE_IDENTITY_API_KEY as string | undefined
  if (!apiKey) throw new Error('Missing VITE_IDENTITY_API_KEY')
  const projectId = (import.meta.env.VITE_GCP_PROJECT_ID as string | undefined) || 'sk-pico-ys83-orgasm-test'
  const app = getApps()[0] ?? initializeApp({
    apiKey,
    authDomain: `${projectId}.firebaseapp.com`,
    projectId,
  })
  const auth = initializeAuth(app, { persistence: browserLocalPersistence })
  const tenantId = (import.meta.env.VITE_USER_TENANT as string | undefined) || 'Users-oum0c'
  if (tenantId) auth.tenantId = tenantId
  cachedAuth = auth
  return auth
}

export async function waitForInitialUser(): Promise<User | null> {
  const auth = getFirebaseAuth()
  if (auth.currentUser) return auth.currentUser
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(auth, (user) => {
      unsub()
      resolve(user)
    })
  })
}

export async function getFirebaseIdToken(forceRefresh = false): Promise<string> {
  const user = await waitForInitialUser()
  if (!user) return ''
  return user.getIdToken(forceRefresh)
}

export async function firebaseSignIn(email: string, password: string): Promise<User> {
  const cred = await signInWithEmailAndPassword(getFirebaseAuth(), email, password)
  return cred.user
}

export async function firebaseSignUp(email: string, password: string): Promise<User> {
  const cred = await createUserWithEmailAndPassword(getFirebaseAuth(), email, password)
  return cred.user
}

export async function firebaseSignOut(): Promise<void> {
  await signOut(getFirebaseAuth())
}
