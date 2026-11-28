import { defineFunction } from '@aws-amplify/backend'

export const helloFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'hello',
  entry: './handler.ts',
})
