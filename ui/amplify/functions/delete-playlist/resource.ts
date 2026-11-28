import { defineFunction } from '@aws-amplify/backend'

export const deletePlaylistFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'delete-playlist',
  entry: './handler.ts',
})
