import { defineFunction } from '@aws-amplify/backend'

export const deleteContributorFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'delete-contributor',
  entry: './handler.ts',
})
