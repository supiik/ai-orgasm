import { randomInt } from 'node:crypto'
import { NotFoundError } from './errors.ts'

const MASK_64 = (1n << 64n) - 1n
const CUSTOM_EPOCH = 1_700_000_000_000n
const RANDOM_BITS_MASK = 0x3fffffn

function wrap64(x: bigint): bigint {
  return x & MASK_64
}

function reverse64(x: bigint): bigint {
  let result = 0n
  let value = wrap64(x)
  for (let i = 0; i < 64; i++) {
    result = (result << 1n) | (value & 1n)
    value >>= 1n
  }
  return result
}

const secretKey = BigInt(`0x${process.env.ID_GENERATOR_SECRET ?? '0000000000000000'}`)

export function generateId(): bigint {
  const offsetMs = BigInt(Date.now()) - CUSTOM_EPOCH
  const random = BigInt(randomInt(0, 0x400000)) & RANDOM_BITS_MASK
  return wrap64((offsetMs << 22n) | random)
}

export function formatId(prefix: string, id: bigint): string {
  const reversed = reverse64(wrap64(id ^ secretKey))
  return `${prefix}-${reversed.toString(16).padStart(16, '0')}`
}

export function parseId(prefixedId: string): bigint {
  const hex = prefixedId.slice(prefixedId.lastIndexOf('-') + 1)
  if (!/^[0-9a-fA-F]{1,16}$/.test(hex)) {
    throw new NotFoundError('Malformed id')
  }
  return wrap64(reverse64(BigInt(`0x${hex}`)) ^ secretKey)
}
