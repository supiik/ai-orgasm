import { defineFunction } from '@aws-amplify/backend'

export const spotifyConnectFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'spotify-connect',
  entry: './handler.ts',
})
