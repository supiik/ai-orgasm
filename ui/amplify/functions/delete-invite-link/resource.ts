import { defineFunction } from '@aws-amplify/backend'

export const deleteInviteLinkFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'delete-invite-link',
  entry: './handler.ts',
})
