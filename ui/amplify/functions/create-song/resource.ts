import { defineFunction } from '@aws-amplify/backend'

export const createSongFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'create-song',
  entry: './handler.ts',
})
