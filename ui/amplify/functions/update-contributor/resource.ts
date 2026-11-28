import { defineFunction } from '@aws-amplify/backend'

export const updateContributorFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'update-contributor',
  entry: './handler.ts',
})
