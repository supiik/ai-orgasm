import { SuspendedError } from '../lib/errors.ts'
import type { Store } from '../repositories/store.ts'

export function makeSuspensionService(store: Store) {
  return {
    async assertNotSuspended(tenantId: number): Promise<void> {
      const org = await store.organizations.findById(tenantId)
      if (org?.suspendedAt) throw new SuspendedError()
    },
  }
}
