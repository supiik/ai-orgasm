import { defineFunction } from '@aws-amplify/backend'

export const listContributedPlaylistsByContributorFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'list-contributed-playlists-by-contributor',
  entry: './handler.ts',
})
