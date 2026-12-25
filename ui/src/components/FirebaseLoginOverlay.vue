<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { ShieldCheck } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import LoginShell from '@supiik/pico-ui/LoginShell.vue'
import type { IdentityState } from '@supiik/pico-security/identity'
import { getFirebaseIdToken, getIdentity } from '@/firebaseAuth'
import { getPendingInviteToken, clearPendingInviteToken } from '@/lib/pendingInvite'
import { useAuthStore } from '@/stores/auth'
import { Select, SelectItem } from '@/components/ui/select'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import type { ContributorResponse } from '@orgasm/backend-client'

interface OrganizationOption {
  id: number
  slug: string
  name: string
}

const { t } = useI18n()
const authStore = useAuthStore()
const router = useRouter()
const identity = getIdentity()

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') ?? ''

const brand = {
  productName: 'Orgasm',
  orgName: 'Pico Aquatic',
}

const state = ref<IdentityState>(identity.state())
const checkingLink = ref(false)
const linkError = ref<string | null>(null)
const organizations = ref<OrganizationOption[]>([])
const linkName = ref('')
const linkOrgSlug = ref('')
const linking = ref(false)
const inviteOrg = ref<OrganizationOption | null>(null)
const inviteToken = ref<string | null>(null)

async function apiFetch(path: string, init?: RequestInit) {
  const token = await getFirebaseIdToken()
  return fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...init?.headers,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  })
}

async function checkLinked() {
  if (!state.value.session) return
  checkingLink.value = true
  linkError.value = null
  try {
    await authStore.loadFirebaseSession()
    const res = await apiFetch('/api/v1/contributors/me')
    if (res.ok) {
      const me = (await res.json()) as ContributorResponse
      authStore.setCognitoContributor(me)
      clearPendingInviteToken()
      return
    }
    if (res.status !== 403) {
      const data = await res.json().catch(() => ({}))
      linkError.value = data.message || `Error (${res.status})`
      return
    }
    const pendingToken = getPendingInviteToken()
    if (pendingToken) {
      const invRes = await apiFetch(`/api/v1/organizations/invite/${encodeURIComponent(pendingToken)}`)
      if (invRes.ok) {
        inviteOrg.value = (await invRes.json()) as OrganizationOption
        inviteToken.value = pendingToken
        return
      }
      clearPendingInviteToken()
    }
    const orgRes = await apiFetch('/api/v1/organizations')
    if (orgRes.ok) {
      organizations.value = (await orgRes.json()) as OrganizationOption[]
      if (organizations.value.length === 1) linkOrgSlug.value = organizations.value[0].slug
    }
  } catch (e) {
    linkError.value = e instanceof Error ? e.message : String(e)
  } finally {
    checkingLink.value = false
  }
}

async function completeLink() {
  if (!linkName.value.trim() || (!inviteToken.value && !linkOrgSlug.value)) return
  linking.value = true
  linkError.value = null
  try {
    const res = await apiFetch('/api/v1/link', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(
        inviteToken.value
          ? { inviteToken: inviteToken.value, name: linkName.value.trim() }
          : { organizationSlug: linkOrgSlug.value, name: linkName.value.trim() },
      ),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({}))
      throw new Error(data.message || `Link failed (${res.status})`)
    }
    const linked = (await res.json()) as ContributorResponse
    authStore.setCognitoContributor(linked)
    clearPendingInviteToken()
  } catch (e) {
    linkError.value = e instanceof Error ? e.message : String(e)
  } finally {
    linking.value = false
  }
}

async function signOutUser() {
  await identity.logout()
  authStore.currentContributor = null
  authStore.isAuthenticated = false
}

let unsub: (() => void) | undefined
onMounted(() => {
  unsub = identity.subscribe((next) => {
    const wasSignedIn = Boolean(state.value.session)
    state.value = next
    if (next.session && !wasSignedIn) checkLinked()
  })
  if (state.value.session) checkLinked()
})
onUnmounted(() => unsub?.())
</script>

<template>
  <LoginShell
    v-if="!state.session"
    :brand="brand"
    :step="state.step"
    :busy="state.busy"
    :error="state.error"
    :totp-secret="state.totpEnroll?.secretKey"
    @credentials="(c) => identity.signIn(c.email, c.password)"
    @totp="(code) => identity.submitTotp(code)"
    @reset="(email) => identity.requestReset(email)"
    @back="identity.backToCredentials()"
    @forgot="identity.forgotPassword()"
  />

  <div v-else class="fixed inset-0 z-50 flex items-center justify-center bg-background/95 p-4 overflow-y-auto">
    <div class="bg-card rounded-lg border p-6 shadow-lg max-w-md w-full space-y-4">
      <div class="text-center space-y-1">
        <h2 class="text-xl font-bold">{{ t('app.title') }}</h2>
        <p class="text-xs text-muted-foreground">{{ t('auth.linkTitle') }}</p>
      </div>

      <p v-if="checkingLink" class="text-sm text-muted-foreground text-center">{{ t('common.loading') }}</p>
      <template v-else>
        <form class="space-y-3" @submit.prevent="completeLink">
          <div v-if="inviteOrg" class="rounded-md border bg-muted/40 px-3 py-2 text-sm">
            {{ t('auth.joiningOrg', { name: inviteOrg.name }) }}
          </div>
          <div v-else>
            <Label for="fb-org">{{ t('auth.organization') }}</Label>
            <Select id="fb-org" v-model="linkOrgSlug" class="mt-1">
              <SelectItem v-for="org in organizations" :key="org.id" :value="org.slug">
                {{ org.name }}
              </SelectItem>
            </Select>
          </div>
          <div>
            <Label for="fb-name">{{ t('contributors.name') }}</Label>
            <Input id="fb-name" v-model="linkName" required class="mt-1" />
          </div>
          <p v-if="linkError" class="text-xs text-destructive">{{ linkError }}</p>
          <Button type="submit" class="w-full" :disabled="linking">
            {{ linking ? t('common.loading') : t('auth.completeLink') }}
          </Button>
        </form>
        <div class="flex items-center justify-between pt-2 border-t text-xs">
          <button v-if="authStore.isAdmin" type="button" class="inline-flex items-center gap-1 text-primary underline" @click="router.push('/admin')">
            <ShieldCheck class="h-3.5 w-3.5" /> {{ t('nav.admin') }}
          </button>
          <button type="button" class="text-muted-foreground underline ml-auto" @click="signOutUser">
            {{ t('auth.signOut') }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
