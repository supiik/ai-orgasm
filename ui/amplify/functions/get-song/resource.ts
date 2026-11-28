import { defineFunction } from '@aws-amplify/backend'

export const getSongFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'get-song',
  entry: './handler.ts',
})
