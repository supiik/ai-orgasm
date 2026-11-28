import { defineFunction } from '@aws-amplify/backend'

export const createInviteLinkFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'create-invite-link',
  entry: './handler.ts',
})
