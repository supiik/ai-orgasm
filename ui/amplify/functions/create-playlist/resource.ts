import { defineFunction } from '@aws-amplify/backend'

export const createPlaylistFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'create-playlist',
  entry: './handler.ts',
})
