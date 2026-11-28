import { defineFunction } from '@aws-amplify/backend'

export const setContributorOrgAdminFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'set-contributor-org-admin',
  entry: './handler.ts',
})
