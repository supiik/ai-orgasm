import { defineFunction } from '@aws-amplify/backend'

export const adminUpdateOrganizationFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'admin-update-organization',
  entry: './handler.ts',
})
