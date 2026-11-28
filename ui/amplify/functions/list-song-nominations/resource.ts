import { defineFunction } from '@aws-amplify/backend'

export const listSongNominationsFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-song-nominations',
  entry: './handler.ts',
})
