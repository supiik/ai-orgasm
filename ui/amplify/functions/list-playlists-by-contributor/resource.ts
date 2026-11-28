import { defineFunction } from '@aws-amplify/backend'

export const listPlaylistsByContributorFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-playlists-by-contributor',
  entry: './handler.ts',
})
