import { defineFunction } from '@aws-amplify/backend'

export const getOrganizationByInviteFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'get-organization-by-invite',
  entry: './handler.ts',
})
