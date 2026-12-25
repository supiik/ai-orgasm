// KEK on Google Cloud: Cloud KMS (projects/...) in prod, Secret Manager (/...) in test.
import type { KeyManagementServiceClient } from '@google-cloud/kms'
import type { SecretManagerServiceClient } from '@google-cloud/secret-manager'
import { makeVault } from '@supiik/pico-security/crypto'
import type { Vault } from '@supiik/pico-security/crypto'
import { itemDekStore, kmsWrapper, ssmWrapper } from '@supiik/pico-security/kek'
import type { DekItems, KekAws } from '@supiik/pico-security/kek'
import { APP } from '../pii.ts'
import { grpcCode, readSecret, secretId } from './secrets.ts'

const ALREADY_EXISTS = 6

const aad = (context: Record<string, string>) =>
  Buffer.from(JSON.stringify(Object.keys(context).sort().map((k) => [k, context[k]])))

export interface GcpKekClients {
  kms: Pick<KeyManagementServiceClient, 'encrypt' | 'decrypt'>
  secrets: Pick<SecretManagerServiceClient, 'accessSecretVersion' | 'createSecret' | 'addSecretVersion'>
  project: string
  region: string
}

export function gcpKek({ kms, secrets, project, region }: GcpKekClients): KekAws {
  const read = (name: string) => readSecret(secrets, project, name, '1')
  return {
    async kmsEncrypt(keyId, plaintext, context) {
      const [r] = await kms.encrypt({
        name: keyId,
        plaintext: Buffer.from(plaintext),
        additionalAuthenticatedData: aad(context),
      })
      return { keyId, blob: new Uint8Array(r.ciphertext as Uint8Array) }
    },
    async kmsDecrypt(keyId, blob, context) {
      const [r] = await kms.decrypt({
        name: keyId,
        ciphertext: Buffer.from(blob),
        additionalAuthenticatedData: aad(context),
      })
      return new Uint8Array(r.plaintext as Uint8Array)
    },
    ssmGet: read,
    async ssmPutIfAbsent(name, value) {
      const id = secretId(name)
      try {
        await secrets.createSecret({
          parent: `projects/${project}`,
          secretId: id,
          secret: { replication: { userManaged: { replicas: [{ location: region }] } } },
        })
      } catch (e) {
        if (grpcCode(e) !== ALREADY_EXISTS) throw e
      }
      if (await read(name)) return
      await secrets.addSecretVersion({
        parent: `projects/${project}/secrets/${id}`,
        payload: { data: Buffer.from(value, 'utf8') },
      })
    },
  }
}

export function gcpVault(kek: string, aws: KekAws, items: DekItems): Vault {
  const wrapper = kek.startsWith('projects/') ? kmsWrapper(kek, aws) : kek.startsWith('/') ? ssmWrapper(kek, aws) : null
  if (!wrapper) throw new Error('KEK must be a Cloud KMS key (projects/...) or Secret Manager path (/...)')
  return makeVault({ app: APP, wrapper, store: itemDekStore(items) })
}
