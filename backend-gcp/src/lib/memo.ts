export function memoize<V>(fn: (key: bigint) => Promise<V>): (key: bigint) => Promise<V> {
  const cache = new Map<bigint, Promise<V>>()
  return (key) => {
    const hit = cache.get(key)
    if (hit) return hit
    const pending = fn(key)
    cache.set(key, pending)
    return pending
  }
}
