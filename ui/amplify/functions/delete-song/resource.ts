import { defineFunction } from '@aws-amplify/backend'

export const deleteSongFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'delete-song',
  entry: './handler.ts',
})
