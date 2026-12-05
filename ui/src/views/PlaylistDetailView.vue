<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { type PlaylistResponse, type NominationResponse, PlaylistStatus, NominationStatus } from '@orgasm/backend-client'
import { api, type GuessEntry, type SongRatingEntry, type SongSearchHit } from '@/api'
import { useAuthStore } from '@/stores/auth'
import { canOpenPlaylist, canStartGuessing, canPublish, canExportSpotify } from '@/lib/playlistPermissions'
import { ArrowLeft, Pencil, Play, Send, CheckCircle, XCircle, BookOpen, Headphones, Star, Music, Copy, Check } from 'lucide-vue-next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import PlaylistStatusBadge from '@/components/PlaylistStatusBadge.vue'
import ContributorSelect from '@/components/ContributorSelect.vue'
import SongUrlBadge from '@/components/SongUrlBadge.vue'
import SongSearch from '@/components/SongSearch.vue'

const route = useRoute()
const router = useRouter()
const { t, d } = useI18n()
const authStore = useAuthStore()

const isLead = computed(() =>
  authStore.isLeadOf(playlist.value?.leadContributorId)
)

const myId = computed(() => authStore.currentContributor?.id ?? '')

const id = route.params.id as string
// SDK playlist plus fields the API returns but the generated model does not have yet
type Playlist = PlaylistResponse & {
  ratingType?: string | null
  leadContributorName?: string | null
  leadContributorAvatarUrl?: string | null
  spotifyPlaylistId?: string | null
  spotifyPlaylistUrl?: string | null
}
const playlist = ref<Playlist | null>(null)
const nominations = ref<NominationResponse[]>([])
const songMap = ref<Record<string, { name: string; artist: string; url: string | null }>>({})
const contributorMap = ref<Record<string, { name: string; avatarUrl: string | null }>>({})
const guesses = ref<GuessEntry[]>([])
const songRatings = ref<SongRatingEntry[]>([])
const loading = ref(true)
const error = ref<string | null>(null)

async function load() {
  loading.value = true
  error.value = null
  try {
    const { data } = await api.playlists().get(id)
    playlist.value = data
    if (data.status === PlaylistStatus.Open || data.status === PlaylistStatus.Guessing || data.status === PlaylistStatus.Published) {
      await loadNominations()
    }
    if (data.status === PlaylistStatus.Guessing || data.status === PlaylistStatus.Published) {
      await loadGuesses()
    }
    if (data.status === PlaylistStatus.Published && (data as Playlist).ratingType) {
      await loadSongRatings()
    }
  } catch {
    error.value = t('playlist.notFound')
  } finally {
    loading.value = false
  }
}

async function loadGuesses() {
  try {
    const { data } = await api.guesses().list(id)
    guesses.value = data
  } catch {}
}

async function loadSongRatings() {
  try {
    const { data } = await api.songRatings().list(id)
    songRatings.value = data
    syncMyStarsFromServer()
  } catch {}
}

async function loadNominations() {
  try {
    const { data } = await api.nominations().list(id)
    nominations.value = data.content ?? []
    await Promise.all([resolveNominationDetails(), loadAllContributors()])
  } catch {
    // non-critical
  }
}

async function loadAllContributors() {
  try {
    const { data } = await api.contributors().list(0, 100)
    allContributors.value = (data.content ?? []).map(c => ({ id: c.id!, name: c.name!, avatarUrl: c.avatarUrl ?? null }))
  } catch {}
}

async function resolveNominationDetails() {
  const songIds = [...new Set(nominations.value.map(n => n.songId!).filter(Boolean))]
  const contributorIds = [...new Set(nominations.value.map(n => n.nominatedById!).filter(Boolean))]
  await Promise.allSettled([
    ...songIds.map(async sid => {
      try {
        const { data } = await api.songs().get(sid)
        songMap.value[sid] = { name: data.name!, artist: data.artist!, url: data.url ?? null }
      } catch {}
    }),
    ...contributorIds.map(async cid => {
      try {
        const { data } = await api.contributors().get(cid)
        contributorMap.value[cid] = { name: data.name!, avatarUrl: data.avatarUrl ?? null }
      } catch {}
    }),
  ])
}

onMounted(async () => {
  await load()
  // Returning from the Spotify connect redirect (see SpotifyCallbackView.vue) — strip the marker
  // so a refresh doesn't re-trigger, then auto-retry the export now that Spotify is connected.
  if (route.query.spotifyConnected === '1') {
    router.replace({ path: route.path })
    if (canExportSpotify(playlist.value?.status, isLead.value)) {
      await exportSpotifyPlaylist()
    }
  }
})

function formatDate(iso: string | null | undefined) {
  if (!iso) return '—'
  return d(new Date(iso), 'dateTime')
}

const deadlinePassed = computed(() => {
  if (!playlist.value?.deadline) return false
  return new Date(playlist.value.deadline) < new Date()
})

const guessingDeadlinePassed = computed(() => {
  if (!playlist.value?.guessingDeadline) return false
  return new Date(playlist.value!.guessingDeadline) < new Date()
})

// ── Edit dialog (name/description/maxNominationsPerContributor) ───────────────
// Same fields as PlaylistsView.vue's table dialog, and gated the same way: only while the
// playlist is still NEW. Once opened, this base-fields edit is no longer offered at all —
// extending a deadline afterward is a separate, lead-only action (see the deadline dialog below).

const canEditBaseFields = computed(() => playlist.value?.status === PlaylistStatus.New)

// Mirrors SongsView.vue's isConflict — the backend rejects a duplicate name with a 409.
function isConflict(e: unknown): boolean {
  if (e && typeof e === 'object' && 'response' in e) {
    return (e as { response?: { status?: number } }).response?.status === 409
  }
  return e instanceof Error && /409/.test(e.message)
}

const editOpen = ref(false)
const editForm = ref({ name: '', description: '', maxNominationsPerContributor: 1 })
const editError = ref<string | null>(null)
const saving = ref(false)

function openEdit() {
  editForm.value = {
    name: playlist.value!.name!,
    description: playlist.value!.description ?? '',
    maxNominationsPerContributor: playlist.value?.maxNominationsPerContributor ?? 1,
  }
  editError.value = null
  editOpen.value = true
}

async function submitEdit() {
  if (!editForm.value.name.trim()) { editError.value = t('common.nameRequired'); return }
  saving.value = true
  editError.value = null
  try {
    const { data } = await api.playlists().update(id, {
      name: editForm.value.name.trim(),
      description: editForm.value.description.trim() || undefined,
      maxNominationsPerContributor: editForm.value.maxNominationsPerContributor,
    })
    playlist.value = data
    editOpen.value = false
  } catch (e) {
    editError.value = isConflict(e) ? t('playlists.nameTaken') : t('common.saveFailed')
  } finally {
    saving.value = false
  }
}

// ── Deadline dialog ────────────────────────────────────────────────────────────
// Deadlines are editable only by the lead, and only while the playlist is in the phase that
// deadline governs — the same rule the API enforces (see amplify/lib/services/playlist.ts).
const canEditDeadline = computed(() => isLead.value && playlist.value?.status === PlaylistStatus.Open)
const canEditGuessingDeadline = computed(() => isLead.value && playlist.value?.status === PlaylistStatus.Guessing)

/** ISO date-time → `YYYY-MM-DD` in local time, for an `<input type="date">`. */
function toDateInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// A deadline can be extended into the future but never moved back before today — used as the
// date input's `min` and re-checked in submitDeadlineEdit() since `min` alone doesn't stop every browser/input.
const todayDateInput = computed(() => toDateInput(new Date().toISOString()))

/** `YYYY-MM-DD` → ISO date-time at the end of that local day, so the whole chosen day counts. */
function fromDateInput(date: string): string {
  return new Date(`${date}T23:59:59`).toISOString()
}

const deadlineEditOpen = ref(false)
const deadlineEditForm = ref({ deadline: '', guessingDeadline: '' })
const deadlineEditError = ref<string | null>(null)
const deadlineSaving = ref(false)

function openDeadlineEdit() {
  deadlineEditForm.value = {
    deadline: toDateInput(playlist.value!.deadline),
    guessingDeadline: toDateInput(playlist.value!.guessingDeadline),
  }
  deadlineEditError.value = null
  deadlineEditOpen.value = true
}

async function submitDeadlineEdit() {
  if (canEditDeadline.value && !deadlineEditForm.value.deadline) { deadlineEditError.value = t('playlist.nominationDeadlineRequired'); return }
  if (canEditGuessingDeadline.value && !deadlineEditForm.value.guessingDeadline) { deadlineEditError.value = t('playlist.guessingDeadlineRequired'); return }
  if (canEditDeadline.value && deadlineEditForm.value.deadline < todayDateInput.value) { deadlineEditError.value = t('playlist.deadlineInPast'); return }
  if (canEditGuessingDeadline.value && deadlineEditForm.value.guessingDeadline < todayDateInput.value) { deadlineEditError.value = t('playlist.deadlineInPast'); return }
  deadlineSaving.value = true
  deadlineEditError.value = null
  try {
    const { data } = await api.playlists().update(id, {
      name: playlist.value!.name!,
      ...(canEditDeadline.value && { deadline: fromDateInput(deadlineEditForm.value.deadline) }),
      ...(canEditGuessingDeadline.value && { guessingDeadline: fromDateInput(deadlineEditForm.value.guessingDeadline) }),
    })
    playlist.value = data
    deadlineEditOpen.value = false
  } catch {
    deadlineEditError.value = t('common.saveFailed')
  } finally {
    deadlineSaving.value = false
  }
}

// ── Open playlist dialog ──────────────────────────────────────────────────────

const openOpen = ref(false)
const openForm = ref({ contributorId: '', deadline: '' })
const openError = ref<string | null>(null)
const opening = ref(false)

function showOpen() {
  const d = new Date(); d.setDate(d.getDate() + 14)
  const defaultDeadline = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  openForm.value = { contributorId: myId.value, deadline: defaultDeadline }
  openError.value = null
  openOpen.value = true
  if (!allContributors.value.length) loadAllContributors()
}

async function submitOpen() {
  if (!openForm.value.contributorId.trim()) { openError.value = t('playlist.contributorRequired'); return }
  if (!openForm.value.deadline) { openError.value = t('playlist.deadlineRequired'); return }
  opening.value = true
  openError.value = null
  try {
    const { data } = await api.playlists().open(id, {
      contributorId: openForm.value.contributorId.trim(),
      deadline: new Date(`${openForm.value.deadline}T00:00:00`).toISOString(),
    })
    playlist.value = data
    openOpen.value = false
    await loadNominations()
  } catch (e: unknown) {
    openError.value = extractDetail(e) ?? t('playlist.openFailed')
  } finally {
    opening.value = false
  }
}

// ── Nominate song dialog ──────────────────────────────────────────────────────

const nominateOpen = ref(false)
const nominateForm = ref({ contributorId: '', artist: '', name: '', album: '', releaseYear: '', url: '' })
const nominateError = ref<string | null>(null)
const nominating = ref(false)
const allContributors = ref<Array<{ id: string; name: string; avatarUrl: string | null }>>([])

const visibleNominations = computed(() =>
  playlist.value?.status === PlaylistStatus.Published
    ? nominations.value.filter(n => n.status === NominationStatus.Approved)
    : nominations.value,
)

const allNominationsReviewed = computed(() =>
  nominations.value.length > 0 && nominations.value.every(n => n.status !== NominationStatus.Pending),
)

const activeNominationCounts = computed(() => {
  const counts: Record<string, number> = {}
  for (const n of nominations.value) {
    if (n.status === NominationStatus.Declined || !n.nominatedById) continue
    counts[n.nominatedById] = (counts[n.nominatedById] ?? 0) + 1
  }
  return counts
})

const maxNominationsPerContributor = computed(() => playlist.value?.maxNominationsPerContributor ?? 1)

const eligibleContributors = computed(() =>
  allContributors.value.filter((c) => (activeNominationCounts.value[c.id] ?? 0) < maxNominationsPerContributor.value),
)

const myNominationCapReached = computed(() =>
  !!myId.value && (activeNominationCounts.value[myId.value] ?? 0) >= maxNominationsPerContributor.value,
)

const approvedNoms = computed(() =>
  nominations.value.filter(n => n.status === NominationStatus.Approved)
)

const guesserPool = computed(() => {
  const ids = new Set(approvedNoms.value.map(n => n.nominatedById).filter(Boolean))
  return allContributors.value
    .filter(c => ids.has(c.id))
    .sort((a, b) => a.name.localeCompare(b.name))
})

const guessMatrix = computed(() => {
  const m: Record<string, Record<string, string>> = {}
  for (const g of guesses.value) {
    if (!m[g.nominationId]) m[g.nominationId] = {}
    m[g.nominationId][g.guesserId] = g.guessedContributorId
  }
  return m
})

const allSubmitted = computed(() => {
  const submitted = new Set(guesses.value.map(g => g.guesserId))
  return guesserPool.value.length > 0 && guesserPool.value.every(c => submitted.has(c.id))
})

const songCorrectCounts = computed(() => {
  const result: Record<string, { correct: number; total: number }> = {}
  for (const nom of approvedNoms.value) {
    let correct = 0, total = 0
    for (const guesser of guesserPool.value) {
      if (guesser.id === nom.nominatedById) continue
      total++
      if (guessMatrix.value[nom.id!]?.[guesser.id] === nom.nominatedById) correct++
    }
    result[nom.id!] = { correct, total }
  }
  return result
})

const guesserCorrectCounts = computed(() => {
  const result: Record<string, { correct: number; total: number }> = {}
  for (const guesser of guesserPool.value) {
    let correct = 0, total = 0
    for (const nom of approvedNoms.value) {
      if (nom.nominatedById === guesser.id) continue
      total++
      if (guessMatrix.value[nom.id!]?.[guesser.id] === nom.nominatedById) correct++
    }
    result[guesser.id] = { correct, total }
  }
  return result
})

const showMatrix = computed(() =>
  playlist.value?.status === PlaylistStatus.Published ||
  (playlist.value?.status === PlaylistStatus.Guessing && allSubmitted.value)
)

// ── Song ratings ─────────────────────────────────────────────────────────────

const ratingType = computed(() => playlist.value?.ratingType as string | null)

const STAR_TO_POINTS: Record<string, number[]> = {
  LINEAR: [0, 1, 2, 3],
  FIBONACCI: [0, 5, 8, 13],
  BEST_SONG: [0, 1],
}

const maxStars = computed(() => ratingType.value === 'BEST_SONG' ? 1 : 3)

const myStars = ref<Record<string, number>>({})
const ratingError = ref<string | null>(null)
const submittingRating = ref(false)

/** Rebuild the local star state from the rows the server holds for the current contributor. */
function syncMyStarsFromServer() {
  const points = STAR_TO_POINTS[ratingType.value ?? '']
  if (!points || !myId.value) return
  const stars: Record<string, number> = {}
  for (const r of songRatings.value) {
    if (r.contributorId !== myId.value) continue
    const star = points.indexOf(r.points)
    if (star > 0) stars[r.nominationId] = star
  }
  myStars.value = stars
}

/** True once the local stars match what the server holds — i.e. nothing is pending. */
const ratingsSaved = computed(() => {
  const points = STAR_TO_POINTS[ratingType.value ?? '']
  if (!points || !myId.value) return false
  const mine = songRatings.value.filter(r => r.contributorId === myId.value)
  if (mine.length === 0 || mine.length !== Object.keys(myStars.value).length) return false
  return mine.every(r => points.indexOf(r.points) === myStars.value[r.nominationId])
})

function starsForNom(nomId: string): number {
  return myStars.value[nomId] ?? 0
}

function clickStar(nomId: string, star: number) {
  const current = starsForNom(nomId)
  if (current === star) {
    delete myStars.value[nomId]
  } else {
    if (ratingType.value === 'BEST_SONG') {
      myStars.value = { [nomId]: 1 }
    } else {
      const existing = Object.entries(myStars.value).find(([, v]) => v === star)
      if (existing) delete myStars.value[existing[0]]
      myStars.value[nomId] = star
    }
  }
  autoSubmitRatings()
}

const ratingComplete = computed(() => {
  const points = STAR_TO_POINTS[ratingType.value ?? '']
  if (!points) return false
  const expected = points.filter(p => p > 0).length
  return Object.keys(myStars.value).length === expected
})

async function autoSubmitRatings() {
  if (!myId.value || !ratingComplete.value) return
  submittingRating.value = true
  ratingError.value = null
  try {
    const points = STAR_TO_POINTS[ratingType.value ?? ''] ?? []
    const ratings = Object.entries(myStars.value).map(([nominationId, stars]) => ({
      nominationId,
      points: points[stars] ?? stars,
    }))
    await api.songRatings().submit(id, { contributorId: myId.value, ratings })
    await loadSongRatings()
  } catch (e: unknown) {
    ratingError.value = extractDetail(e) ?? t('playlist.submitRatingsFailed')
  } finally {
    submittingRating.value = false
  }
}

const songTotalPoints = computed(() => {
  const result: Record<string, number> = {}
  for (const r of songRatings.value) {
    result[r.nominationId] = (result[r.nominationId] ?? 0) + r.points
  }
  return result
})

const ratingTypeLabel = computed(() => {
  const rt = ratingType.value
  return rt && rt in STAR_TO_POINTS ? t(`ratingType.${rt as keyof typeof STAR_TO_POINTS}`) : ''
})

function showNominate(contributorId = '') {
  nominateForm.value = { contributorId: contributorId || myId.value, artist: '', name: '', album: '', releaseYear: '', url: '' }
  nominateError.value = null
  nominateOpen.value = true
}

// The dialog never lets you pick a contributor — it's always either you (the generic
// "Nominate" button) or whoever's row you clicked "Nominate for" on, both already fixed by the
// time the dialog opens. This just resolves a display name for that already-decided contributor.
const nominateContributorName = computed(() => {
  if (nominateForm.value.contributorId === myId.value) return authStore.currentContributor?.name ?? ''
  return allContributors.value.find(c => c.id === nominateForm.value.contributorId)?.name ?? ''
})

function applySearchHit(hit: SongSearchHit) {
  nominateForm.value = {
    ...nominateForm.value,
    artist: hit.artist,
    name: hit.name,
    album: hit.album ?? '',
    releaseYear: hit.releaseYear != null ? String(hit.releaseYear) : '',
  }
  nominateError.value = null
}

async function submitNominate() {
  if (!nominateForm.value.contributorId || !nominateForm.value.artist.trim() || !nominateForm.value.name.trim()) {
    nominateError.value = t('playlist.nominateFieldsRequired')
    return
  }
  nominating.value = true
  nominateError.value = null
  try {
    const year = nominateForm.value.releaseYear ? parseInt(nominateForm.value.releaseYear) : undefined
    const { data: song } = await api.songs().create({
      artist: nominateForm.value.artist.trim(),
      name: nominateForm.value.name.trim(),
      album: nominateForm.value.album.trim() || undefined,
      releaseYear: year,
      url: nominateForm.value.url.trim() || undefined,
    })
    await api.nominations().create(id, {
      contributorId: nominateForm.value.contributorId,
      songId: song.id!,
    })
    nominateOpen.value = false
    await loadNominations()
  } catch (e: unknown) {
    nominateError.value = extractDetail(e) ?? t('playlist.nominateFailed')
  } finally {
    nominating.value = false
  }
}

// ── Approve / Decline ─────────────────────────────────────────────────────────

async function reviewNomination(nomId: string, action: 'approve' | 'decline') {
  const reviewerId = playlist.value?.leadContributorId
  if (!reviewerId) return
  try {
    if (action === 'approve') {
      await api.nominations().approve(nomId, { reviewerId })
    } else {
      await api.nominations().decline(nomId, { reviewerId })
    }
    await loadNominations()
  } catch {}
}

// ── Start guessing ────────────────────────────────────────────────────────────

async function startGuessing() {
  const contributorId = playlist.value?.leadContributorId
  if (!contributorId) return
  try {
    const { data } = await api.playlists().startGuessing(id, { contributorId })
    playlist.value = data
    await loadNominations()
  } catch (e: unknown) {
    error.value = extractDetail(e) ?? t('playlist.startGuessingFailed')
  }
}

// ── Publish ──────────────────────────────────────────────────────────────────

const publishing = ref(false)

async function publish() {
  publishing.value = true
  try {
    const { data } = await api.playlists().publish(id, { contributorId: myId.value })
    playlist.value = data
    await loadGuesses()
  } catch (e: unknown) {
    console.error('Failed to publish playlist', e)
  } finally {
    publishing.value = false
  }
}

// ── Spotify export ───────────────────────────────────────────────────────────
// Button → check connection → not connected shows an inline "Connect Spotify" prompt that
// redirects to Spotify's OAuth consent screen → Spotify redirects back to SpotifyCallbackView.vue
// → that routes back here with ?spotifyConnected=1, which onMounted uses to auto-retry the export.

const spotifyConnecting = ref(false)
const spotifyExporting = ref(false)
const spotifyNeedsConnect = ref(false)
const spotifyError = ref<string | null>(null)
const spotifyResult = ref<{ matchedCount: number; skippedSongs: string[] } | null>(null)
const spotifyLinkCopied = ref(false)

async function exportSpotifyPlaylist() {
  spotifyError.value = null
  spotifyNeedsConnect.value = false
  spotifyExporting.value = true
  try {
    const { data: status } = await api.spotify().status()
    if (!status.connected) {
      spotifyNeedsConnect.value = true
      return
    }
    const { data } = await api.spotify().exportPlaylist(id)
    if (playlist.value) {
      playlist.value = { ...playlist.value, spotifyPlaylistId: data.spotifyPlaylistId, spotifyPlaylistUrl: data.spotifyPlaylistUrl }
    }
    spotifyResult.value = { matchedCount: data.matchedCount, skippedSongs: data.skippedSongs }
  } catch (e: unknown) {
    spotifyError.value = extractDetail(e) ?? t('playlist.spotifyExportFailed')
  } finally {
    spotifyExporting.value = false
  }
}

async function connectSpotify() {
  spotifyConnecting.value = true
  try {
    const { data } = await api.spotify().authorizeUrl(id)
    window.location.href = data.authorizeUrl
  } catch (e: unknown) {
    spotifyError.value = extractDetail(e) ?? t('playlist.spotifyExportFailed')
    spotifyConnecting.value = false
  }
}

async function copySpotifyLink() {
  const url = playlist.value?.spotifyPlaylistUrl
  if (!url) return
  await navigator.clipboard.writeText(url)
  spotifyLinkCopied.value = true
  setTimeout(() => { spotifyLinkCopied.value = false }, 2000)
}

// ── helpers ───────────────────────────────────────────────────────────────────

function extractDetail(e: unknown): string | null {
  if (e && typeof e === 'object' && 'response' in e) {
    const r = (e as { response?: { data?: { detail?: string; message?: string; title?: string } } }).response
    return r?.data?.detail ?? r?.data?.message ?? r?.data?.title ?? null
  }
  if (e instanceof Error) return e.message
  return null
}

function statusLabel(s: NominationStatus | undefined) {
  if (s === NominationStatus.Approved) return t('nominationStatus.APPROVED')
  if (s === NominationStatus.Declined) return t('nominationStatus.DECLINED')
  return t('nominationStatus.PENDING')
}

function statusClass(s: NominationStatus | undefined) {
  if (s === NominationStatus.Approved) return 'text-green-600'
  if (s === NominationStatus.Declined) return 'text-destructive'
  return 'text-muted-foreground'
}
</script>

<template>
  <div class="space-y-6 max-w-3xl">

    <!-- Header -->
    <div class="flex items-center gap-3">
      <Button variant="ghost" size="icon" @click="router.back()">
        <ArrowLeft class="h-4 w-4" />
      </Button>
      <h1 class="text-2xl font-semibold">
        <span v-if="loading" class="inline-block w-48 h-7 rounded bg-muted animate-pulse" />
        <span v-else>{{ playlist?.name }}</span>
      </h1>
      <div class="ml-auto flex gap-2">
        <Button v-if="canOpenPlaylist(playlist?.status)" variant="outline" size="sm" @click="showOpen">
          <Play class="h-4 w-4" />
          {{ t('playlist.openForNominations') }}
        </Button>
        <Button v-if="canStartGuessing(playlist?.status, isLead, deadlinePassed, allNominationsReviewed)" variant="outline" size="sm" @click="startGuessing">
          <Headphones class="h-4 w-4" />
          {{ t('playlist.startGuessing') }}
        </Button>
        <Button v-if="canPublish(playlist?.status, isLead)" variant="outline" size="sm" :disabled="publishing" @click="publish">
          <BookOpen class="h-4 w-4" />
          {{ publishing ? t('playlist.publishing') : t('playlist.publish') }}
        </Button>
        <Button v-if="canExportSpotify(playlist?.status, isLead) && !spotifyNeedsConnect" variant="outline" size="sm" :disabled="spotifyExporting" @click="exportSpotifyPlaylist">
          <Music class="h-4 w-4" />
          {{ spotifyExporting ? t('playlist.spotifyExporting') : t('playlist.createSpotifyPlaylist') }}
        </Button>
        <Button v-if="canEditBaseFields" variant="outline" size="sm" @click="openEdit">
          <Pencil class="h-4 w-4" />
          {{ t('common.edit') }}
        </Button>
        <Button v-if="canEditDeadline || canEditGuessingDeadline" variant="outline" size="sm" @click="openDeadlineEdit">
          <Pencil class="h-4 w-4" />
          {{ t('playlist.editDeadline') }}
        </Button>
      </div>
    </div>

    <div v-if="error" class="text-sm text-destructive">{{ error }}</div>

    <!-- Details -->
    <template v-if="playlist">
      <dl class="divide-y divide-border rounded-md border border-border text-sm overflow-hidden [&>div:nth-child(even)]:bg-muted/40">
        <div class="flex px-4 py-3 gap-4">
          <dt class="w-36 shrink-0 text-muted-foreground">{{ t('common.id') }}</dt>
          <dd>{{ playlist.id }}</dd>
        </div>
        <div class="flex px-4 py-3 gap-4">
          <dt class="w-36 shrink-0 text-muted-foreground">{{ t('common.name') }}</dt>
          <dd class="font-medium">{{ playlist.name }}</dd>
        </div>
        <div class="flex px-4 py-3 gap-4">
          <dt class="w-36 shrink-0 text-muted-foreground">{{ t('common.description') }}</dt>
          <dd class="text-muted-foreground">{{ playlist.description ?? '—' }}</dd>
        </div>
        <div class="flex px-4 py-3 gap-4">
          <dt class="w-36 shrink-0 text-muted-foreground">{{ t('common.status') }}</dt>
          <dd><PlaylistStatusBadge v-if="playlist.status" :status="playlist.status" /></dd>
        </div>
        <div class="flex px-4 py-3 gap-4">
          <dt class="w-36 shrink-0 text-muted-foreground">{{ t('playlist.leadContributor') }}</dt>
          <dd>
            <RouterLink v-if="playlist.leadContributorId" :to="`/contributors/${playlist.leadContributorId}`" class="flex items-center gap-2 w-fit hover:underline underline-offset-2">
              <img v-if="playlist.leadContributorAvatarUrl" :src="playlist.leadContributorAvatarUrl" :alt="playlist.leadContributorName ?? undefined" class="w-6 h-6 rounded-full object-cover shrink-0" />
              <div v-else class="w-6 h-6 rounded-full bg-muted shrink-0" />
              <span>{{ playlist.leadContributorName ?? playlist.leadContributorId }}</span>
            </RouterLink>
            <span v-else class="text-muted-foreground">—</span>
          </dd>
        </div>
        <div class="flex px-4 py-3 gap-4">
          <dt class="w-36 shrink-0 text-muted-foreground">{{ t('playlist.deadline') }}</dt>
          <dd :class="deadlinePassed ? 'text-destructive' : ''">
            {{ formatDate(playlist.deadline) }}
            <span v-if="deadlinePassed" class="ml-1 text-xs">{{ t('common.passed') }}</span>
          </dd>
        </div>
        <div v-if="playlist.guessingDeadline" class="flex px-4 py-3 gap-4">
          <dt class="w-36 shrink-0 text-muted-foreground">{{ t('playlist.guessingDeadline') }}</dt>
          <dd :class="guessingDeadlinePassed ? 'text-destructive' : ''">
            {{ formatDate(playlist.guessingDeadline) }}
            <span v-if="guessingDeadlinePassed" class="ml-1 text-xs">{{ t('common.passed') }}</span>
          </dd>
        </div>
        <div class="flex px-4 py-3 gap-4">
          <dt class="w-36 shrink-0 text-muted-foreground">{{ t('common.created') }}</dt>
          <dd>{{ formatDate(playlist.createdAt) }}</dd>
        </div>
        <div class="flex px-4 py-3 gap-4">
          <dt class="w-36 shrink-0 text-muted-foreground">{{ t('common.updated') }}</dt>
          <dd>{{ formatDate(playlist.updatedAt) }}</dd>
        </div>
      </dl>

      <!-- Spotify export -->
      <div v-if="spotifyError" class="text-sm text-destructive">{{ spotifyError }}</div>
      <div v-if="spotifyNeedsConnect" class="flex items-center gap-3 rounded-md border border-border p-4 text-sm">
        <Music class="h-5 w-5 shrink-0 text-muted-foreground" />
        <span class="flex-1">{{ t('playlist.spotifyNotConnected') }}</span>
        <Button size="sm" :disabled="spotifyConnecting" @click="connectSpotify">
          {{ spotifyConnecting ? t('playlist.spotifyConnecting') : t('playlist.connectSpotify') }}
        </Button>
      </div>
      <div v-if="playlist.spotifyPlaylistUrl" class="flex items-center gap-3 rounded-md border border-border p-4 text-sm">
        <Music class="h-5 w-5 shrink-0 text-muted-foreground" />
        <a :href="playlist.spotifyPlaylistUrl" target="_blank" rel="noopener noreferrer" class="flex-1 truncate hover:underline underline-offset-2">
          {{ playlist.spotifyPlaylistUrl }}
        </a>
        <Button variant="outline" size="sm" @click="copySpotifyLink">
          <Check v-if="spotifyLinkCopied" class="h-4 w-4" />
          <Copy v-else class="h-4 w-4" />
          {{ spotifyLinkCopied ? t('playlist.spotifyLinkCopied') : t('common.copy') }}
        </Button>
      </div>
      <p v-if="spotifyResult" class="text-sm text-muted-foreground">
        {{ t('playlist.spotifyMatchedCount', spotifyResult.matchedCount) }}
        <span v-if="spotifyResult.skippedSongs.length">
          — {{ t('playlist.songsSkipped', { songs: spotifyResult.skippedSongs.join(', ') }) }}
        </span>
      </p>

      <!-- Nominations section -->
      <section v-if="playlist.status === PlaylistStatus.Open || playlist.status === PlaylistStatus.Guessing || playlist.status === PlaylistStatus.Published">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-lg font-semibold">{{ t('playlist.nominations') }}</h2>
          <Button v-if="playlist.status === PlaylistStatus.Open && !deadlinePassed && !myNominationCapReached" size="sm" @click="showNominate()">
            <Send class="h-4 w-4" />
            {{ t('playlist.nominateSong') }}
          </Button>
          <span v-else-if="playlist.status === PlaylistStatus.Open && !deadlinePassed && myNominationCapReached" class="text-sm text-muted-foreground">
            {{ t('playlist.nominationCapReached') }}
          </span>
        </div>

        <div v-if="visibleNominations.length === 0" class="text-sm text-muted-foreground py-4 text-center border border-border rounded-md">
          {{ t('playlist.noNominations') }}
        </div>

        <div v-else class="divide-y divide-border rounded-md border border-border overflow-hidden [&>div:nth-child(even)]:bg-muted/40">
          <div v-for="nom in visibleNominations" :key="nom.id" class="grid grid-cols-3 items-center px-4 py-3 gap-4 text-sm">
            <!-- Song -->
            <div class="min-w-0">
              <div class="font-medium truncate">{{ songMap[nom.songId!]?.name ?? nom.songId }}</div>
              <div class="text-muted-foreground text-xs truncate">{{ songMap[nom.songId!]?.artist }}</div>
              <SongUrlBadge v-if="songMap[nom.songId!]?.url" :url="songMap[nom.songId!].url!" class="mt-1" />
            </div>
            <!-- Contributor -->
            <div class="flex items-center gap-2 min-w-0 text-xs text-muted-foreground">
              <img v-if="contributorMap[nom.nominatedById!]?.avatarUrl" :src="contributorMap[nom.nominatedById!].avatarUrl!" class="w-5 h-5 rounded-full object-cover shrink-0" :alt="contributorMap[nom.nominatedById!].name" />
              <span class="truncate">{{ contributorMap[nom.nominatedById!]?.name ?? nom.nominatedById }}</span>
            </div>
            <!-- Status / actions -->
            <div class="flex items-center justify-end gap-1">
              <template v-if="isLead && playlist.status === PlaylistStatus.Open">
                <Button v-if="nom.status !== NominationStatus.Declined" size="sm" variant="ghost" :class="nom.status === NominationStatus.Approved ? 'text-green-600' : 'text-muted-foreground hover:text-green-600'" @click="reviewNomination(nom.id!, 'approve')">
                  <CheckCircle class="h-4 w-4" />
                </Button>
                <Button v-if="nom.status !== NominationStatus.Approved" size="sm" variant="ghost" :class="nom.status === NominationStatus.Declined ? 'text-destructive' : 'text-muted-foreground hover:text-destructive'" @click="reviewNomination(nom.id!, 'decline')">
                  <XCircle class="h-4 w-4" />
                </Button>
              </template>
              <span v-else :class="['text-xs font-medium', statusClass(nom.status)]">{{ statusLabel(nom.status) }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- Contributors not yet nominated -->
      <section v-if="playlist.status === PlaylistStatus.Open && !deadlinePassed && eligibleContributors.length > 0">
        <h2 class="text-lg font-semibold mb-3">{{ t('playlist.notYetNominated') }}</h2>
        <div class="divide-y divide-border rounded-md border border-border overflow-hidden [&>div:nth-child(even)]:bg-muted/40">
          <div v-for="c in eligibleContributors" :key="c.id" class="flex items-center px-4 py-3 gap-3 text-sm">
            <img v-if="c.avatarUrl" :src="c.avatarUrl" :alt="c.name" class="w-7 h-7 rounded-full object-cover shrink-0" />
            <div v-else class="w-7 h-7 rounded-full bg-muted shrink-0" />
            <span class="flex-1">{{ c.name }}</span>
            <Button size="sm" variant="ghost" @click="showNominate(c.id)">
              <Send class="h-4 w-4" />
              {{ t('playlist.nominate') }}
            </Button>
          </div>
        </div>
      </section>

      <!-- Rating type info -->
      <div v-if="ratingType" class="flex px-4 py-3 gap-4 border border-border rounded-md text-sm bg-muted/40">
        <dt class="w-36 shrink-0 text-muted-foreground">{{ t('playlist.ratingType') }}</dt>
        <dd class="font-medium">{{ ratingTypeLabel }}</dd>
      </div>

      <!-- Guess matrix -->
      <section v-if="showMatrix">
        <h2 class="text-lg font-semibold mb-3">{{ t('playlist.guessMatrix') }}</h2>
        <div class="overflow-x-auto rounded-md border border-border">
          <table class="text-sm w-full">
            <thead>
              <tr class="bg-muted/60 divide-x divide-border">
                <th class="px-4 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">{{ t('common.song') }}</th>
                <th v-for="guesser in guesserPool" :key="guesser.id" class="px-3 py-2 font-medium whitespace-nowrap text-center">
                  <RouterLink :to="`/contributors/${guesser.id}`" class="flex flex-col items-center gap-1 hover:underline underline-offset-2">
                    <img v-if="guesser.avatarUrl" :src="guesser.avatarUrl" :alt="guesser.name" class="w-6 h-6 rounded-full object-cover" />
                    <div v-else class="w-6 h-6 rounded-full bg-muted" />
                    <span class="text-xs">{{ guesser.name }}</span>
                  </RouterLink>
                </th>
                <th class="px-3 py-2 font-medium whitespace-nowrap text-center text-muted-foreground">{{ t('common.total') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-border">
              <tr v-for="nom in approvedNoms" :key="nom.id" class="divide-x divide-border even:bg-muted/40">
                <td class="px-4 py-2 whitespace-nowrap">
                  <RouterLink :to="`/songs/${nom.songId}`" class="hover:underline underline-offset-2">
                    <div class="font-medium">{{ songMap[nom.songId!]?.name ?? nom.songId }}</div>
                    <div class="text-xs text-muted-foreground">{{ songMap[nom.songId!]?.artist }}</div>
                  </RouterLink>
                </td>
                <td v-for="guesser in guesserPool" :key="guesser.id" class="px-3 py-2 text-center whitespace-nowrap">
                  <span v-if="guesser.id === nom.nominatedById" class="text-muted-foreground">—</span>
                  <template v-else-if="guessMatrix[nom.id!]?.[guesser.id]">
                    <span :class="guessMatrix[nom.id!][guesser.id] === nom.nominatedById ? 'text-green-600 font-medium' : 'text-destructive'">
                      {{ contributorMap[guessMatrix[nom.id!][guesser.id]]?.name ?? guessMatrix[nom.id!][guesser.id] }}
                    </span>
                  </template>
                  <span v-else class="text-muted-foreground">—</span>
                </td>
                <td class="px-3 py-2 text-center whitespace-nowrap font-medium tabular-nums">
                  <span :class="songCorrectCounts[nom.id!]?.correct === songCorrectCounts[nom.id!]?.total ? 'text-green-600' : songCorrectCounts[nom.id!]?.correct === 0 ? 'text-muted-foreground' : ''">
                    {{ songCorrectCounts[nom.id!]?.correct ?? 0 }}/{{ songCorrectCounts[nom.id!]?.total ?? 0 }}
                  </span>
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr class="bg-muted/60 divide-x divide-border border-t border-border">
                <td class="px-4 py-2 font-medium text-muted-foreground whitespace-nowrap">{{ t('common.total') }}</td>
                <td v-for="guesser in guesserPool" :key="guesser.id" class="px-3 py-2 text-center whitespace-nowrap font-medium tabular-nums">
                  <span :class="guesserCorrectCounts[guesser.id]?.correct === guesserCorrectCounts[guesser.id]?.total ? 'text-green-600' : guesserCorrectCounts[guesser.id]?.correct === 0 ? 'text-muted-foreground' : ''">
                    {{ guesserCorrectCounts[guesser.id]?.correct ?? 0 }}/{{ guesserCorrectCounts[guesser.id]?.total ?? 0 }}
                  </span>
                </td>
                <td class="px-3 py-2 text-center text-muted-foreground">—</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <!-- Song ratings section -->
      <section v-if="playlist.status === PlaylistStatus.Published && ratingType">
        <h2 class="text-lg font-semibold mb-3">{{ t('playlist.songRatings') }}</h2>
        <p class="text-xs text-muted-foreground mb-3">{{ ratingTypeLabel }}</p>
        <p v-if="ratingError" class="text-sm text-destructive mb-3">{{ ratingError }}</p>
        <p v-else-if="myId" class="text-xs mb-3" :class="ratingsSaved ? 'text-muted-foreground' : 'text-amber-600 dark:text-amber-400'">
          <template v-if="submittingRating">{{ t('playlist.ratingsSaving') }}</template>
          <template v-else-if="ratingsSaved">{{ t('playlist.ratingsSaved') }}</template>
          <template v-else>{{ t('playlist.ratingsIncomplete', maxStars) }}</template>
        </p>

        <div class="divide-y divide-border rounded-md border border-border overflow-hidden">
          <div v-for="nom in approvedNoms" :key="nom.id" class="flex items-center px-4 py-3 gap-4 text-sm even:bg-muted/40">
            <div class="flex-1 min-w-0">
              <div class="font-medium truncate">{{ songMap[nom.songId!]?.name ?? nom.songId }}</div>
              <div class="text-xs text-muted-foreground truncate">{{ songMap[nom.songId!]?.artist }}</div>
            </div>
            <div class="flex items-center gap-0.5 shrink-0">
              <template v-if="nom.nominatedById === myId">
                <span class="text-xs text-muted-foreground italic">{{ t('playlist.yourNomination') }}</span>
              </template>
              <template v-else>
                <button
                  v-for="star in maxStars"
                  :key="star"
                  :disabled="!myId"
                  class="p-0.5 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                  @click="clickStar(nom.id!, star)"
                >
                  <Star
                    class="h-5 w-5"
                    :class="starsForNom(nom.id!) >= star
                      ? 'text-yellow-500 fill-yellow-500'
                      : 'text-muted-foreground/40 hover:text-yellow-400'"
                  />
                </button>
              </template>
            </div>
            <div class="w-16 text-right tabular-nums shrink-0">
              <span class="font-semibold">{{ songTotalPoints[nom.id!] ?? 0 }}</span>
              <span class="text-muted-foreground text-xs"> {{ t('playlist.pts') }}</span>
            </div>
            <div class="flex flex-wrap gap-1 w-40 shrink-0">
              <span
                v-for="r in songRatings.filter(sr => sr.nominationId === nom.id)"
                :key="r.contributorId"
                class="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs"
              >
                {{ r.contributorName }}
                <span class="font-medium">{{ r.points }}</span>
              </span>
            </div>
          </div>
        </div>
      </section>
    </template>

  </div>

  <!-- Edit dialog -->
  <Dialog v-model:open="editOpen">
    <DialogContent>
      <DialogHeader><DialogTitle>{{ t('playlists.editTitle') }}</DialogTitle></DialogHeader>
      <form class="space-y-4" @submit.prevent="submitEdit">
        <div class="space-y-1.5">
          <Label for="edit-name">{{ t('common.name') }} <span class="text-destructive">*</span></Label>
          <Input id="edit-name" v-model="editForm.name" :placeholder="t('playlists.namePlaceholder')" autofocus />
        </div>
        <div class="space-y-1.5">
          <Label for="edit-desc">{{ t('common.description') }}</Label>
          <Textarea id="edit-desc" v-model="editForm.description" :placeholder="t('playlists.descriptionPlaceholder')" />
        </div>
        <div class="space-y-1.5">
          <Label for="edit-max-nominations">{{ t('playlists.maxNominationsPerContributor') }}</Label>
          <Input id="edit-max-nominations" v-model.number="editForm.maxNominationsPerContributor" type="number" min="1" max="3" step="1" />
        </div>
        <p v-if="editError" class="text-sm text-destructive">{{ editError }}</p>
      </form>
      <DialogFooter>
        <Button variant="outline" :disabled="saving" @click="editOpen = false">{{ t('common.cancel') }}</Button>
        <Button :disabled="saving" @click="submitEdit">{{ saving ? t('common.saving') : t('common.save') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <!-- Deadline edit dialog -->
  <Dialog v-model:open="deadlineEditOpen">
    <DialogContent>
      <DialogHeader><DialogTitle>{{ t('playlist.editDeadline') }}</DialogTitle></DialogHeader>
      <form class="space-y-4" @submit.prevent="submitDeadlineEdit">
        <div v-if="canEditDeadline" class="space-y-1.5">
          <Label for="edit-deadline">{{ t('playlist.nominationDeadline') }} <span class="text-destructive">*</span></Label>
          <Input id="edit-deadline" v-model="deadlineEditForm.deadline" type="date" :min="todayDateInput" autofocus />
        </div>
        <div v-if="canEditGuessingDeadline" class="space-y-1.5">
          <Label for="edit-guessing-deadline">{{ t('playlist.guessingDeadline') }} <span class="text-destructive">*</span></Label>
          <Input id="edit-guessing-deadline" v-model="deadlineEditForm.guessingDeadline" type="date" :min="todayDateInput" autofocus />
        </div>
        <p v-if="deadlineEditError" class="text-sm text-destructive">{{ deadlineEditError }}</p>
      </form>
      <DialogFooter>
        <Button variant="outline" :disabled="deadlineSaving" @click="deadlineEditOpen = false">{{ t('common.cancel') }}</Button>
        <Button :disabled="deadlineSaving" @click="submitDeadlineEdit">{{ deadlineSaving ? t('common.saving') : t('common.save') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <!-- Open playlist dialog -->
  <Dialog v-model:open="openOpen">
    <DialogContent>
      <DialogHeader><DialogTitle>{{ t('playlist.openDialogTitle') }}</DialogTitle></DialogHeader>
      <form class="space-y-4" @submit.prevent="submitOpen">
        <div class="space-y-1.5">
          <Label>{{ t('playlist.leadContributor') }} <span class="text-destructive">*</span></Label>
          <ContributorSelect v-model="openForm.contributorId" :contributors="allContributors" :placeholder="t('playlist.selectLead')" />
        </div>
        <div class="space-y-1.5">
          <Label for="open-deadline">{{ t('playlist.nominationDeadline') }} <span class="text-destructive">*</span></Label>
          <Input id="open-deadline" v-model="openForm.deadline" type="date" />
        </div>
        <p v-if="openError" class="text-sm text-destructive">{{ openError }}</p>
      </form>
      <DialogFooter>
        <Button variant="outline" :disabled="opening" @click="openOpen = false">{{ t('common.cancel') }}</Button>
        <Button :disabled="opening" @click="submitOpen">{{ opening ? t('playlist.opening') : t('playlist.open') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <!-- Nominate song dialog -->
  <Dialog v-model:open="nominateOpen">
    <DialogContent>
      <DialogHeader><DialogTitle>{{ t('playlist.nominateDialogTitle') }}</DialogTitle></DialogHeader>
      <form class="space-y-4" @submit.prevent="submitNominate">
        <div class="space-y-1.5">
          <Label>{{ t('playlist.nominatingAs') }}</Label>
          <div class="flex h-9 items-center rounded-md border border-input bg-muted/40 px-3 text-sm">
            {{ nominateContributorName || '—' }}
          </div>
        </div>
        <div class="border-t border-border pt-4 space-y-3">
          <p class="text-xs font-medium text-muted-foreground uppercase tracking-wide">{{ t('common.song') }}</p>
          <div class="space-y-1.5">
            <Label for="nom-search">{{ t('songSearch.label') }}</Label>
            <SongSearch input-id="nom-search" @select="applySearchHit" />
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <Label for="nom-artist">{{ t('common.artist') }} <span class="text-destructive">*</span></Label>
              <Input id="nom-artist" v-model="nominateForm.artist" placeholder="Radiohead" />
            </div>
            <div class="space-y-1.5">
              <Label for="nom-name">{{ t('common.title') }} <span class="text-destructive">*</span></Label>
              <Input id="nom-name" v-model="nominateForm.name" placeholder="Creep" />
            </div>
            <div class="space-y-1.5">
              <Label for="nom-album">{{ t('common.album') }}</Label>
              <Input id="nom-album" v-model="nominateForm.album" placeholder="Pablo Honey" />
            </div>
            <div class="space-y-1.5">
              <Label for="nom-year">{{ t('common.year') }}</Label>
              <Input id="nom-year" v-model="nominateForm.releaseYear" type="number" placeholder="1993" />
            </div>
          </div>
          <div class="space-y-1.5">
            <Label for="nom-url">{{ t('common.link') }}</Label>
            <Input id="nom-url" v-model="nominateForm.url" type="url" placeholder="https://…" />
          </div>
        </div>
        <p v-if="nominateError" class="text-sm text-destructive">{{ nominateError }}</p>
      </form>
      <DialogFooter>
        <Button variant="outline" :disabled="nominating" @click="nominateOpen = false">{{ t('common.cancel') }}</Button>
        <Button :disabled="nominating" @click="submitNominate">{{ nominating ? t('playlist.nominating') : t('playlist.nominate') }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>

</template>
