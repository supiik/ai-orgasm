import { defineFunction } from '@aws-amplify/backend'

export const adminListOrgContributorsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'admin-list-org-contributors',
  entry: './handler.ts',
})
