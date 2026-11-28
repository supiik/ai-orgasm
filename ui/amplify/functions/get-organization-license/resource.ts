import { defineFunction } from '@aws-amplify/backend'

export const getOrganizationLicenseFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'get-organization-license',
  entry: './handler.ts',
})
