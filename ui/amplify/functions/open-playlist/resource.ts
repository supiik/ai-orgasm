import { defineFunction } from '@aws-amplify/backend'

export const openPlaylistFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'open-playlist',
  entry: './handler.ts',
})
