import { defineFunction } from '@aws-amplify/backend'

export const listSongRatingsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-song-ratings',
  entry: './handler.ts',
})
