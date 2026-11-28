import { defineFunction } from '@aws-amplify/backend'

export const approveNominationFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'approve-nomination',
  entry: './handler.ts',
})
