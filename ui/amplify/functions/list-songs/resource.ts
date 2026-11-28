import { defineFunction } from '@aws-amplify/backend'

export const listSongsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-songs',
  entry: './handler.ts',
})
