// Personal data encryption constants shared with orgasm-admin.
export const APP = 'orgasm'
export const READERS = ['orgasm', 'orgasm-admin']
export const CONTRIBUTOR_PII = ['name', 'email', 'avatarUrl', 'spotify'] as const
export const orgSubject = (tenantId: number) => `org#${tenantId}`
