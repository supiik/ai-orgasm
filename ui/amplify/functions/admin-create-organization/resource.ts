import { defineFunction } from '@aws-amplify/backend'

export const adminCreateOrganizationFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'admin-create-organization',
  entry: './handler.ts',
})
