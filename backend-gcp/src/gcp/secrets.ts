// Google Cloud Secret Manager adapter implementing SecretReader.
import type { SecretManagerServiceClient } from '@google-cloud/secret-manager'
import type { SecretReader } from '../ports.ts'

export const NOT_FOUND = 5
export const grpcCode = (e: unknown) => (e as { code?: unknown } | null)?.code

/** Converts "/a/b/c" -> "a__b__c" unambiguously. */
export function secretId(name: string): string {
  const parts = name.replace(/^\/+/, '').split('/')
  if (parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p) || p.includes('__'))) {
    throw new Error('Invalid secret name')
  }
  const id = parts.join('__')
  if (id.length > 255) throw new Error('Invalid secret name')
  return id
}

export async function readSecret(
  client: Pick<SecretManagerServiceClient, 'accessSecretVersion'>,
  project: string,
  name: string,
  version: string,
): Promise<string | undefined> {
  try {
    const [r] = await client.accessSecretVersion({
      name: `projects/${project}/secrets/${secretId(name)}/versions/${version}`,
    })
    const data = r.payload?.data
    if (!data) return undefined
    return typeof data === 'string' ? data : Buffer.from(data).toString('utf8')
  } catch (e) {
    if (grpcCode(e) === NOT_FOUND) return undefined
    throw e
  }
}

export function secretManagerReader(
  client: Pick<SecretManagerServiceClient, 'accessSecretVersion'>,
  project: string,
): SecretReader {
  return {
    async get(name) {
      return (await readSecret(client, project, name, 'latest')) || null
    },
  }
}
