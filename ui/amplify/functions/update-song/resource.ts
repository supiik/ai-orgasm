import { defineFunction } from '@aws-amplify/backend'

export const updateSongFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'update-song',
  entry: './handler.ts',
})
