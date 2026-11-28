import { defineFunction } from '@aws-amplify/backend'

export const listContributorsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-contributors',
  entry: './handler.ts',
})
