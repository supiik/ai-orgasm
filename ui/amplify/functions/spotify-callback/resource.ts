import { defineFunction } from '@aws-amplify/backend'

export const spotifyCallbackFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'spotify-callback',
  entry: './handler.ts',
})
