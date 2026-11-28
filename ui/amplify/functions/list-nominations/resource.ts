import { defineFunction } from '@aws-amplify/backend'

export const listNominationsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-nominations',
  entry: './handler.ts',
})
