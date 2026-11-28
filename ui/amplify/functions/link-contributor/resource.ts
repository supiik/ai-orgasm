import { defineFunction } from '@aws-amplify/backend'

export const linkContributorFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'link-contributor',
  entry: './handler.ts',
})
