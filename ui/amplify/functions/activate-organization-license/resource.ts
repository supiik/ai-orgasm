import { defineFunction } from '@aws-amplify/backend'

export const activateOrganizationLicenseFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'activate-organization-license',
  entry: './handler.ts',
})
