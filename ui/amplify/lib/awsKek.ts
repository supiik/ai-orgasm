import { DecryptCommand, EncryptCommand, KMSClient } from '@aws-sdk/client-kms'
import { GetParameterCommand, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm'
import { GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb'
import type { DekItems, KekAws } from '@supiik/pico-security/kek'
import { ddb } from './dynamodb'

/** AWS calls for the shared KEK (`@supiik/pico-security/kek`): KMS in main, an SSM SecureString in test. */
export function awsKek(kms = new KMSClient({}), ssm = new SSMClient({})): KekAws {
  return {
    async kmsEncrypt(keyId, plaintext, context) {
      const r = await kms.send(new EncryptCommand({ KeyId: keyId, Plaintext: plaintext, EncryptionContext: context }))
      return { keyId: r.KeyId ?? keyId, blob: r.CiphertextBlob! }
    },
    async kmsDecrypt(keyId, blob, context) {
      const r = await kms.send(new DecryptCommand({ KeyId: keyId, CiphertextBlob: blob, EncryptionContext: context }))
      return r.Plaintext!
    },
    async ssmGet(name) {
      try {
        return (await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }))).Parameter?.Value
      } catch (e) {
        if ((e as Error).name === 'ParameterNotFound') return undefined
        throw e
      }
    },
    async ssmPutIfAbsent(name, value, description) {
      try {
        await ssm.send(new PutParameterCommand({ Name: name, Type: 'SecureString', Overwrite: false, Value: value, Description: description }))
      } catch (e) {
        if ((e as Error).name !== 'ParameterAlreadyExists') throw e
      }
    },
  }
}

/** DEK records live in the table of the data they protect (pk `dek#<subject>`, sk `dek`, d = JSON). */
export function dynamoDekItems(table: string): DekItems {
  return {
    async get(pk, sk) {
      const r = await ddb.send(new GetItemCommand({ TableName: table, Key: { pk: { S: pk }, sk: { S: sk } }, ConsistentRead: true }))
      return r.Item?.d?.S
    },
    async putIfAbsent(pk, sk, d) {
      try {
        await ddb.send(new PutItemCommand({
          TableName: table, Item: { pk: { S: pk }, sk: { S: sk }, d: { S: d } }, ConditionExpression: 'attribute_not_exists(pk)',
        }))
        return true
      } catch (e) {
        if ((e as Error).name === 'ConditionalCheckFailedException') return false
        throw e
      }
    },
  }
}
