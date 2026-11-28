import { defineBackend } from '@aws-amplify/backend'
import { FunctionUrlAuthType, type CfnFunction, type IFunction, type Function as CdkFunction } from 'aws-cdk-lib/aws-lambda'
import { PolicyStatement } from 'aws-cdk-lib/aws-iam'
import { auth } from './auth/resource'
import { fnSpecs } from './functions'
import { createTables } from './tables'
import { StringParameter } from 'aws-cdk-lib/aws-ssm'

import { helloFn } from './functions/hello/resource'
import { createPlaylistFn } from './functions/create-playlist/resource'
import { getPlaylistFn } from './functions/get-playlist/resource'
import { listPlaylistsFn } from './functions/list-playlists/resource'
import { updatePlaylistFn } from './functions/update-playlist/resource'
import { deletePlaylistFn } from './functions/delete-playlist/resource'
import { createSongFn } from './functions/create-song/resource'
import { getSongFn } from './functions/get-song/resource'
import { listSongsFn } from './functions/list-songs/resource'
import { updateSongFn } from './functions/update-song/resource'
import { deleteSongFn } from './functions/delete-song/resource'
import { searchSongsFn } from './functions/search-songs/resource'
import { createContributorFn } from './functions/create-contributor/resource'
import { getContributorFn } from './functions/get-contributor/resource'
import { listContributorsFn } from './functions/list-contributors/resource'
import { updateContributorFn } from './functions/update-contributor/resource'
import { setContributorOrgAdminFn } from './functions/set-contributor-org-admin/resource'
import { deleteContributorFn } from './functions/delete-contributor/resource'
import { listOrganizationsFn } from './functions/list-organizations/resource'
import { getOrganizationByInviteFn } from './functions/get-organization-by-invite/resource'
import { getInviteLinkFn } from './functions/get-invite-link/resource'
import { createInviteLinkFn } from './functions/create-invite-link/resource'
import { deleteInviteLinkFn } from './functions/delete-invite-link/resource'
import { openPlaylistFn } from './functions/open-playlist/resource'
import { listPlaylistsByContributorFn } from './functions/list-playlists-by-contributor/resource'
import { listContributedPlaylistsByContributorFn } from './functions/list-contributed-playlists-by-contributor/resource'
import { nominateSongFn } from './functions/nominate-song/resource'
import { listNominationsFn } from './functions/list-nominations/resource'
import { listSongNominationsFn } from './functions/list-song-nominations/resource'
import { approveNominationFn } from './functions/approve-nomination/resource'
import { declineNominationFn } from './functions/decline-nomination/resource'
import { startGuessingFn } from './functions/start-guessing/resource'
import { submitGuessesFn } from './functions/submit-guesses/resource'
import { listGuessesFn } from './functions/list-guesses/resource'
import { listRankingsFn } from './functions/list-rankings/resource'
import { submitRatingsFn } from './functions/submit-ratings/resource'
import { listSongRatingsFn } from './functions/list-song-ratings/resource'
import { publishPlaylistFn } from './functions/publish-playlist/resource'
import { linkContributorFn } from './functions/link-contributor/resource'
import { getCurrentContributorFn } from './functions/get-current-contributor/resource'
import { getOrganizationLicenseFn } from './functions/get-organization-license/resource'
import { activateOrganizationLicenseFn } from './functions/activate-organization-license/resource'
import { adminListOrganizationsFn } from './functions/admin-list-organizations/resource'
import { adminCreateOrganizationFn } from './functions/admin-create-organization/resource'
import { adminUpdateOrganizationFn } from './functions/admin-update-organization/resource'
import { adminListOrgContributorsFn } from './functions/admin-list-org-contributors/resource'
import { adminAddOrgContributorFn } from './functions/admin-add-org-contributor/resource'
import { adminExportOrganizationFn } from './functions/admin-export-organization/resource'
import { spotifyConnectFn } from './functions/spotify-connect/resource'
import { spotifyStatusFn } from './functions/spotify-status/resource'
import { spotifyCallbackFn } from './functions/spotify-callback/resource'
import { spotifyExportFn } from './functions/spotify-export/resource'
import { backendHash } from '../scripts/backend-deploy.ts'

const backend = defineBackend({
  auth,
  helloFn,
  createPlaylistFn,
  getPlaylistFn,
  listPlaylistsFn,
  updatePlaylistFn,
  deletePlaylistFn,
  createSongFn,
  getSongFn,
  listSongsFn,
  updateSongFn,
  deleteSongFn,
  searchSongsFn,
  createContributorFn,
  getContributorFn,
  listContributorsFn,
  updateContributorFn,
  deleteContributorFn,
  setContributorOrgAdminFn,
  listOrganizationsFn,
  getOrganizationByInviteFn,
  getInviteLinkFn,
  createInviteLinkFn,
  deleteInviteLinkFn,
  openPlaylistFn,
  listPlaylistsByContributorFn,
  listContributedPlaylistsByContributorFn,
  nominateSongFn,
  listNominationsFn,
  listSongNominationsFn,
  approveNominationFn,
  declineNominationFn,
  startGuessingFn,
  submitGuessesFn,
  listGuessesFn,
  listRankingsFn,
  submitRatingsFn,
  listSongRatingsFn,
  publishPlaylistFn,
  linkContributorFn,
  getCurrentContributorFn,
  getOrganizationLicenseFn,
  activateOrganizationLicenseFn,
  adminListOrganizationsFn,
  adminCreateOrganizationFn,
  adminUpdateOrganizationFn,
  adminListOrgContributorsFn,
  adminAddOrgContributorFn,
  adminExportOrganizationFn,
  spotifyConnectFn,
  spotifyStatusFn,
  spotifyCallbackFn,
  spotifyExportFn,
})

// Per-branch env name: `ampx pipeline-deploy --branch <name>` sets AWS_BRANCH in the Amplify
// Hosting build environment; `ampx sandbox` falls back to a fixed local dev name.
const envName = process.env.AWS_BRANCH ?? 'sandbox'

const stack = backend.createStack('LambdaApi')
const tables = createTables(stack, envName)

const userPool = backend.auth.resources.userPool
const userPoolClient = backend.auth.resources.userPoolClient

// Administration lives in the separate orgasm-admin app (supiik/orgasm-admin, sign-in via aquarium SSO). It
// finds this branch's customer pool here (cognito-idp:ListUsers when adding a member by email); the table names
// are deterministic (`orgasm-<name>-<branch>`), so they need no parameter.
new StringParameter(stack, 'ProductUserPoolIdParam', {
  parameterName: `/products/orgasm/${envName}/userPoolId`,
  stringValue: userPool.userPoolId,
  description: 'orgasm customer pool id for orgasm-admin',
})

const sharedEnv: Record<string, string> = {
  DYNAMODB_TABLE_PLAYLISTS: tables.playlists.tableName,
  DYNAMODB_TABLE_LICENSES: tables.licenses.tableName,
  // Organization licences: 'on' = expired/missing licence makes members read-only and the member
  // cap is enforced. Off by default — switch on once every existing organization has a licence.
  LICENSE_ENFORCEMENT: process.env.LICENSE_ENFORCEMENT ?? 'off',
  DYNAMODB_TABLE_SONGS: tables.songs.tableName,
  DYNAMODB_TABLE_CONTRIBUTORS: tables.contributors.tableName,
  DYNAMODB_TABLE_ORGANIZATIONS: tables.organizations.tableName,
  DYNAMODB_TABLE_NOMINATIONS: tables.nominations.tableName,
  DYNAMODB_TABLE_GUESSES: tables.guesses.tableName,
  DYNAMODB_TABLE_GUESS_SUBMISSIONS: tables.guessSubmissions.tableName,
  DYNAMODB_TABLE_SONG_RATINGS: tables.songRatings.tableName,
  DYNAMODB_TABLE_PLAYLIST_RANKINGS: tables.playlistRankings.tableName,
  COGNITO_USER_POOL_ID: userPool.userPoolId,
  COGNITO_CLIENT_ID: userPoolClient.userPoolClientId,
  // Keys lib/idGenerator.ts's format/parse scrambling. Unset at deploy time means the all-zero
  // default key, i.e. the external id representation is a plain reversible transform of the DB id.
  ID_GENERATOR_SECRET: process.env.ID_GENERATOR_SECRET ?? '0000000000000000',
  // lib/logger.ts: `service.environment` on every log line, and the minimum level emitted.
  APP_ENV: process.env.APP_ENV ?? envName,
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'INFO',
  // lib/songSearch: which external catalogue backs `search-songs`, and the User-Agent MusicBrainz
  // requires (app/version + a contact URL). Both optional — see the registry's defaults.
  ...(process.env.SONG_SEARCH_PROVIDER ? { SONG_SEARCH_PROVIDER: process.env.SONG_SEARCH_PROVIDER } : {}),
  ...(process.env.SONG_SEARCH_USER_AGENT ? { SONG_SEARCH_USER_AGENT: process.env.SONG_SEARCH_USER_AGENT } : {}),
  // lib/spotify + lib/services/spotify.ts: Spotify app credentials, the redirect URI registered
  // with that app (the UI's own /spotify/callback route — see CLAUDE.md), and the key for
  // lib/spotify/state.ts's HMAC-signed OAuth `state` param. All optional to leave unset in a
  // sandbox that isn't exercising this feature; an unset state secret falls back to all-zero,
  // same plaintext-default precedent as ID_GENERATOR_SECRET.
  ...(process.env.SPOTIFY_CLIENT_ID ? { SPOTIFY_CLIENT_ID: process.env.SPOTIFY_CLIENT_ID } : {}),
  ...(process.env.SPOTIFY_CLIENT_SECRET ? { SPOTIFY_CLIENT_SECRET: process.env.SPOTIFY_CLIENT_SECRET } : {}),
  ...(process.env.SPOTIFY_REDIRECT_URI ? { SPOTIFY_REDIRECT_URI: process.env.SPOTIFY_REDIRECT_URI } : {}),
  SPOTIFY_STATE_SECRET: process.env.SPOTIFY_STATE_SECRET ?? '0000000000000000',
}

/**
 * Correlation headers accepted from and exposed to browsers on every Function URL, on top of
 * each spec's own list: `traceparent` lets a caller join its trace, `x-request-id` lets it
 * choose/quote the request id (lib/tracing.ts).
 */
const correlationHeaders = ['traceparent', 'x-request-id']

/**
 * Browser origins allowed to call the Function URLs. Defaults to `*` because the deployed origin
 * is branch-dependent (Amplify Hosting assigns it), so pinning it in code would break every
 * preview branch. Set ALLOWED_ORIGINS in the Amplify Console build environment to a
 * comma-separated list to lock production down. Note the API is token-authenticated, not
 * cookie-authenticated, so `*` does not by itself enable a CSRF-style cross-origin attack.
 */
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '*').split(',').map((o) => o.trim()).filter(Boolean)

/**
 * Reserved concurrency for the endpoints reachable without a bearer token, capping how much
 * Lambda a flood can burn before the auth check (which those endpoints don't have) would matter.
 * AWS requires at least 100 unreserved concurrent executions in the account, and a low account
 * limit makes any reservation fail the deploy — so this is deliberately small and tunable. Set
 * PUBLIC_FN_RESERVED_CONCURRENCY=0 to disable reservations entirely.
 */
const publicReservedConcurrency = Number(process.env.PUBLIC_FN_RESERVED_CONCURRENCY ?? '5')

// Keyed by fnSpecs' `name` — maps each spec to the actual defineFunction resource created above.
const fnResources: Record<string, { resources: { lambda: IFunction } }> = {
  hello: backend.helloFn,
  'create-playlist': backend.createPlaylistFn,
  'get-playlist': backend.getPlaylistFn,
  'list-playlists': backend.listPlaylistsFn,
  'update-playlist': backend.updatePlaylistFn,
  'delete-playlist': backend.deletePlaylistFn,
  'create-song': backend.createSongFn,
  'get-song': backend.getSongFn,
  'list-songs': backend.listSongsFn,
  'update-song': backend.updateSongFn,
  'delete-song': backend.deleteSongFn,
  'search-songs': backend.searchSongsFn,
  'create-contributor': backend.createContributorFn,
  'get-contributor': backend.getContributorFn,
  'list-contributors': backend.listContributorsFn,
  'update-contributor': backend.updateContributorFn,
  'delete-contributor': backend.deleteContributorFn,
  'set-contributor-org-admin': backend.setContributorOrgAdminFn,
  'list-organizations': backend.listOrganizationsFn,
  'get-organization-by-invite': backend.getOrganizationByInviteFn,
  'get-invite-link': backend.getInviteLinkFn,
  'create-invite-link': backend.createInviteLinkFn,
  'delete-invite-link': backend.deleteInviteLinkFn,
  'open-playlist': backend.openPlaylistFn,
  'list-playlists-by-contributor': backend.listPlaylistsByContributorFn,
  'list-contributed-playlists-by-contributor': backend.listContributedPlaylistsByContributorFn,
  'nominate-song': backend.nominateSongFn,
  'list-nominations': backend.listNominationsFn,
  'list-song-nominations': backend.listSongNominationsFn,
  'approve-nomination': backend.approveNominationFn,
  'decline-nomination': backend.declineNominationFn,
  'start-guessing': backend.startGuessingFn,
  'submit-guesses': backend.submitGuessesFn,
  'list-guesses': backend.listGuessesFn,
  'list-rankings': backend.listRankingsFn,
  'submit-ratings': backend.submitRatingsFn,
  'list-song-ratings': backend.listSongRatingsFn,
  'publish-playlist': backend.publishPlaylistFn,
  'link-contributor': backend.linkContributorFn,
  'get-current-contributor': backend.getCurrentContributorFn,
  'get-organization-license': backend.getOrganizationLicenseFn,
  'activate-organization-license': backend.activateOrganizationLicenseFn,
  'admin-list-organizations': backend.adminListOrganizationsFn,
  'admin-create-organization': backend.adminCreateOrganizationFn,
  'admin-update-organization': backend.adminUpdateOrganizationFn,
  'admin-list-org-contributors': backend.adminListOrgContributorsFn,
  'admin-add-org-contributor': backend.adminAddOrgContributorFn,
  'admin-export-organization': backend.adminExportOrganizationFn,
  'spotify-connect': backend.spotifyConnectFn,
  'spotify-status': backend.spotifyStatusFn,
  'spotify-callback': backend.spotifyCallbackFn,
  'spotify-export': backend.spotifyExportFn,
}

const functionUrls: Record<string, string> = {}

// Personal data encryption (lib/pii.ts): KEK shared per branch from aquarium (/aquarium/<env>/kek, aquarium must be
// deployed first). main = KMS key ARN — Decrypt only for our own copies of the DEK (encryption context app = orgasm),
// Encrypt for functions that write contributors (they wrap a new organization DEK for orgasm and orgasm-admin);
// test/sandbox = name of an SSM SecureString with the key (the first writer creates it).
const kekEnv = envName === 'main' ? 'main' : 'test'
const kek = StringParameter.valueForStringParameter(stack, `/aquarium/${kekEnv}/kek`)
function grantKek(fn: IFunction, write: boolean) {
  const f = fn as unknown as CdkFunction
  f.addEnvironment('KEK', kek)
  if (kekEnv === 'main') {
    f.addToRolePolicy(new PolicyStatement({ actions: ['kms:Decrypt'], resources: [kek], conditions: { StringEquals: { 'kms:EncryptionContext:app': 'orgasm' } } }))
    if (write) f.addToRolePolicy(new PolicyStatement({ actions: ['kms:Encrypt'], resources: [kek] }))
  } else {
    f.addToRolePolicy(new PolicyStatement({
      actions: write ? ['ssm:GetParameter', 'ssm:PutParameter'] : ['ssm:GetParameter'],
      resources: [`arn:aws:ssm:${stack.region}:${stack.account}:parameter${kek}`],
    }))
  }
}

for (const spec of fnSpecs) {
  const fn = fnResources[spec.name].resources.lambda
  for (const [key, value] of Object.entries(sharedEnv)) {
    ;(fn as unknown as CdkFunction).addEnvironment(key, value)
  }

  // Least privilege: only the tables a function actually mutates get write access. Everything
  // else it touches — including the `contributors` read `withAuth` performs on every
  // authenticated request — is read-only.
  const writes = new Set(spec.writes ?? [])
  // withAuth reads the organization licence on every non-GET request of a member (services/license.ts),
  // and joining/creating a member checks the cap — so every function that touches `contributors`
  // also reads `licenses` (read-only unless listed in `writes`). withAuth also checks the organization's suspension
  // (services/suspension.ts) on every member request — so those functions read `organizations` too.
  const extra = spec.tables.includes('contributors') ? (['licenses', 'organizations'] as const).filter((t) => !spec.tables.includes(t)) : []
  const tableKeys = [...spec.tables, ...extra]
  for (const tableKey of tableKeys) {
    if (writes.has(tableKey)) tables[tableKey].grantReadWriteData(fn)
    else tables[tableKey].grantReadData(fn)
  }
  if (tableKeys.includes('contributors')) grantKek(fn, writes.has('contributors'))

  if (spec.userPoolActions?.length) {
    userPool.grant(fn, ...spec.userPoolActions)
  }

  const reservedConcurrency = spec.reservedConcurrency ?? (spec.publiclyReachable ? publicReservedConcurrency : undefined)
  if (reservedConcurrency !== undefined && publicReservedConcurrency > 0) {
    ;((fn as unknown as CdkFunction).node.defaultChild as CfnFunction).reservedConcurrentExecutions = reservedConcurrency
  }

  const url = fn.addFunctionUrl({
    authType: FunctionUrlAuthType.NONE,
    cors: {
      allowedOrigins,
      allowedMethods: spec.methods,
      allowedHeaders: [...new Set([...spec.corsHeaders, ...correlationHeaders])],
      exposedHeaders: ['x-request-id'],
    },
  })

  functionUrls[spec.name] = url.url
}

// Announcements and maintenance mode are managed in aquarium and published as static JSON on CloudFront
// (/aquarium/<branch>/noticesUrl). main/test read their own branch; a sandbox reads test.
const aquariumEnv = envName === 'main' ? 'main' : 'test'
const noticesUrl = StringParameter.valueForStringParameter(stack, `/aquarium/${aquariumEnv}/noticesUrl`)

backend.addOutput({
  custom: {
    // odtlačok backendu – build porovná a pri zhode nasadenie preskočí (scripts/backend-deploy.ts)
    backendHash: backendHash(),
    functionUrls,
    noticesUrl,
  },
})
