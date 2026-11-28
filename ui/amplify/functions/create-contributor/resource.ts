import { defineFunction } from '@aws-amplify/backend'

export const createContributorFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'create-contributor',
  entry: './handler.ts',
})
