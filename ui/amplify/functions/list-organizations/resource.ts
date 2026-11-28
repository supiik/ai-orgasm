import { defineFunction } from '@aws-amplify/backend'

export const listOrganizationsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-organizations',
  entry: './handler.ts',
})
