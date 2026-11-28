import { defineFunction } from '@aws-amplify/backend'

export const publishPlaylistFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'publish-playlist',
  entry: './handler.ts',
})
