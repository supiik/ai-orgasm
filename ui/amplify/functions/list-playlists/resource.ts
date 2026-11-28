import { defineFunction } from '@aws-amplify/backend'

export const listPlaylistsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-playlists',
  entry: './handler.ts',
})
