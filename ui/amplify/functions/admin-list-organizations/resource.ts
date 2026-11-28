import { defineFunction } from '@aws-amplify/backend'

export const adminListOrganizationsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'admin-list-organizations',
  entry: './handler.ts',
})
