import { defineFunction } from '@aws-amplify/backend'

export const getPlaylistFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'get-playlist',
  entry: './handler.ts',
})
