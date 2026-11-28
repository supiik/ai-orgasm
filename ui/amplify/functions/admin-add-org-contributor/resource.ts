import { defineFunction } from '@aws-amplify/backend'

export const adminAddOrgContributorFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'admin-add-org-contributor',
  entry: './handler.ts',
})
