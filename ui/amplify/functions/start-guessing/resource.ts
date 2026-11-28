import { defineFunction } from '@aws-amplify/backend'

export const startGuessingFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'start-guessing',
  entry: './handler.ts',
})
