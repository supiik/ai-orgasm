import { defineFunction } from '@aws-amplify/backend'

export const declineNominationFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'decline-nomination',
  entry: './handler.ts',
})
