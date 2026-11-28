import { defineFunction } from '@aws-amplify/backend'

export const listGuessesFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-guesses',
  entry: './handler.ts',
})
