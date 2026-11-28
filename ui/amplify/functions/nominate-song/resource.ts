import { defineFunction } from '@aws-amplify/backend'

export const nominateSongFn = defineFunction({
  logging: { retention: '1 month' },
  name: 'nominate-song',
  entry: './handler.ts',
})
