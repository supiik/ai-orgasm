import { defineFunction } from '@aws-amplify/backend'

export const getInviteLinkFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'get-invite-link',
  entry: './handler.ts',
})
