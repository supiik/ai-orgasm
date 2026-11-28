import { defineFunction } from '@aws-amplify/backend'

export const listRankingsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-rankings',
  entry: './handler.ts',
})
