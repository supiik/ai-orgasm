import { defineFunction } from '@aws-amplify/backend'

export const submitRatingsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'submit-ratings',
  entry: './handler.ts',
})
