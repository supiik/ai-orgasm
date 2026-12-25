// Cloud Run entrypoint for orgasm: node backend-gcp/src/gcp/main.ts
import { Firestore } from '@google-cloud/firestore'
import { KeyManagementServiceClient } from '@google-cloud/kms'
import { SecretManagerServiceClient } from '@google-cloud/secret-manager'
import { initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { configureLog, log } from '@supiik/pico-security/log'
import { makeApp } from '../app.ts'
import { firestoreDekItems, firestoreDocumentDb } from './firestore.ts'
import { gcpKek, gcpVault } from './kek.ts'
import { secretManagerReader } from './secrets.ts'
import { identityDirectory } from './identity.ts'
import { userVerifier } from './verify.ts'
import { createOrgasmServer } from './server.ts'

configureLog({ service: 'orgasm' })

function required(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`Missing environment variable ${name}`)
  return v
}
const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)

const project = required('GCP_PROJECT')
const region = process.env.GCP_REGION || 'europe-west3'
const collection = required('FIRESTORE_COLLECTION')
const db = new Firestore({ projectId: project })
const secrets = new SecretManagerServiceClient()
const userTenant = required('USER_TENANT')
const auth = getAuth(initializeApp({ projectId: project }))
  .tenantManager()
  .authForTenant(userTenant)

const app = makeApp(
  {
    db: firestoreDocumentDb(db, collection),
    secrets: secretManagerReader(secrets, project),
    directory: identityDirectory(auth),
    vault: gcpVault(
      required('KEK'),
      gcpKek({ kms: new KeyManagementServiceClient(), secrets, project, region }),
      firestoreDekItems(db, collection),
    ),
  },
  {
    spotifyPrefix: required('SPOTIFY_PREFIX'),
  },
)

const server = createOrgasmServer({
  app,
  verifyToken: userVerifier(auth, userTenant),
  allowedOrigins: list(process.env.PORTAL_URLS),
})

const port = Number(process.env.PORT || 8080)
server.listen(port, () => log.info('orgasm listening', { port }))
process.on('SIGTERM', () => {
  server.close()
  server.closeIdleConnections()
})
