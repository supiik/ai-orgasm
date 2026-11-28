import { defineFunction } from '@aws-amplify/backend'

export const getCurrentContributorFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'get-current-contributor',
  entry: './handler.ts',
})
