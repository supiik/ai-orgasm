import { defineFunction } from '@aws-amplify/backend'

export const spotifyStatusFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'spotify-status',
  entry: './handler.ts',
})
