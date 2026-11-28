import { defineFunction } from '@aws-amplify/backend'

export const getContributorFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'get-contributor',
  entry: './handler.ts',
})
