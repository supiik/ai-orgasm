import { defineFunction } from '@aws-amplify/backend'

export const submitGuessesFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'submit-guesses',
  entry: './handler.ts',
})
