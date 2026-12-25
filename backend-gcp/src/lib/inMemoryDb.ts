// In-memory DocumentDb for unit and integration tests.
import type { DocumentDb, StoredRecord } from '../ports.ts'

export function memoryDocumentDb(): DocumentDb {
  const tables = new Map<string, Map<string, StoredRecord>>()
  const getTable = (name: string) => {
    let t = tables.get(name)
    if (!t) {
      t = new Map()
      tables.set(name, t)
    }
    return t
  }
  const key = (pk: string, sk: string) => `${pk}\u0000${sk}`

  return {
    async get(table, pk, sk) {
      return getTable(table).get(key(pk, sk))?.data
    },
    async query(table, pk) {
      return [...getTable(table).values()]
        .filter((r) => r.pk === pk)
        .sort((a, b) => (a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0))
        .map((r) => r.data)
    },
    async queryByField(table, field, value) {
      const target = typeof value === 'bigint' ? value.toString() : value
      return [...getTable(table).values()]
        .filter((r) => {
          const v = r.data[field]
          return (typeof v === 'bigint' ? v.toString() : v) === target
        })
        .map((r) => r.data)
    },
    async scan(table) {
      return [...getTable(table).values()].map((r) => r.data)
    },
    async put(table, item, expect) {
      const t = getTable(table)
      const k = key(item.pk, item.sk)
      const existing = t.get(k)
      if (expect === null && existing) return false
      if (typeof expect === 'number' && (!existing || existing.version !== expect)) return false
      t.set(k, { ...item })
      return true
    },
    async delete(table, pk, sk) {
      getTable(table).delete(key(pk, sk))
    },
  }
}
