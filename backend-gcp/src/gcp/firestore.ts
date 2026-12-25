// Firestore (Native mode) adapter implementing DocumentDb and DekItems.
// Layout: <root>/{table}/items/{docId(pk + "#" + sk)} with top-level indexed fields (pk, sk, v, idx_*) and JSON payload `d`.
import type { DocumentData, DocumentReference, Firestore } from '@google-cloud/firestore'
import type { DekItems } from '@supiik/pico-security/kek'
import type { DocumentDb, StoredRecord } from '../ports.ts'

const ALREADY_EXISTS = 6
const INDEXED_FIELDS = ['cognitoSub', 'slug', 'inviteToken', 'playlistId', 'songId', 'organizationId'] as const

export function docId(key: string): string {
  const s = key.replaceAll('%', '%25').replaceAll('/', '%2F')
  if (s === '.' || s === '..') return s.replaceAll('.', '%2E')
  return /^__.*__$/.test(s) ? `%5F${s.slice(1)}` : s
}

function serialize(data: Record<string, unknown>): string {
  return JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? `__bigint__:${v.toString()}` : v))
}

function deserialize(raw: unknown): Record<string, unknown> | undefined {
  if (typeof raw !== 'string') return undefined
  return JSON.parse(raw, (_k, v) => {
    if (typeof v === 'string' && v.startsWith('__bigint__:')) {
      return BigInt(v.slice(11))
    }
    return v
  }) as Record<string, unknown>
}

function indexValue(v: unknown): string | number | undefined {
  if (typeof v === 'bigint') return v.toString()
  if (typeof v === 'string' || typeof v === 'number') return v
  return undefined
}

function buildDoc(item: StoredRecord): DocumentData {
  const doc: DocumentData = {
    pk: item.pk,
    sk: item.sk,
    d: serialize(item.data),
    ...(item.version === undefined ? {} : { v: item.version }),
  }
  for (const field of INDEXED_FIELDS) {
    const val = indexValue(item.data[field])
    if (val !== undefined) doc[`idx_${field}`] = val
  }
  return doc
}

async function createIfAbsent(ref: DocumentReference, data: DocumentData): Promise<boolean> {
  try {
    await ref.create(data)
    return true
  } catch (e) {
    if ((e as { code?: unknown }).code === ALREADY_EXISTS) return false
    throw e
  }
}

const tableCollection = (db: Firestore, root: string, table: string) =>
  db.collection(root).doc(docId(table)).collection('items')

const itemRef = (db: Firestore, root: string, table: string, pk: string, sk: string) =>
  tableCollection(db, root, table).doc(docId(`${pk}\u0000${sk}`))

export function firestoreDocumentDb(db: Firestore, root: string): DocumentDb {
  return {
    async get(table, pk, sk) {
      const snap = await itemRef(db, root, table, pk, sk).get()
      return deserialize(snap.get('d'))
    },
    async query(table, pk) {
      const snap = await tableCollection(db, root, table).where('pk', '==', pk).get()
      const items = snap.docs
        .map((d) => ({ sk: String(d.get('sk') ?? ''), data: deserialize(d.get('d')) }))
        .filter((x): x is { sk: string; data: Record<string, unknown> } => x.data !== undefined)
      items.sort((a, b) => (a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0))
      return items.map((x) => x.data)
    },
    async queryByField(table, field, value) {
      const norm = typeof value === 'bigint' ? value.toString() : value
      const snap = await tableCollection(db, root, table).where(`idx_${field}`, '==', norm).get()
      return snap.docs
        .map((d) => deserialize(d.get('d')))
        .filter((x): x is Record<string, unknown> => x !== undefined)
    },
    async scan(table) {
      const snap = await tableCollection(db, root, table).get()
      return snap.docs
        .map((d) => deserialize(d.get('d')))
        .filter((x): x is Record<string, unknown> => x !== undefined)
    },
    async put(table, item, expect) {
      const ref = itemRef(db, root, table, item.pk, item.sk)
      const data = buildDoc(item)
      if (expect === undefined) {
        await ref.set(data)
        return true
      }
      if (expect === null) return createIfAbsent(ref, data)
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref)
        if (!snap.exists || snap.get('v') !== expect) return false
        tx.set(ref, data)
        return true
      })
    },
    async delete(table, pk, sk) {
      await itemRef(db, root, table, pk, sk).delete()
    },
  }
}

export function firestoreDekItems(db: Firestore, root: string): DekItems {
  const dekRef = (pk: string, sk: string) => itemRef(db, root, 'dek', pk, sk)
  return {
    async get(pk, sk) {
      return (await dekRef(pk, sk).get()).get('d') as string | undefined
    },
    putIfAbsent: (pk, sk, d) => createIfAbsent(dekRef(pk, sk), { pk, sk, d }),
  }
}
