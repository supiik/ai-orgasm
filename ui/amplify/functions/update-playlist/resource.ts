import { defineFunction } from '@aws-amplify/backend'

export const updatePlaylistFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'update-playlist',
  entry: './handler.ts',
})
