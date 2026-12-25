import { formatId } from '../lib/idGenerator.ts'
import { toBigInt, type Store } from '../repositories/store.ts'
import type { AdminService } from './admin.ts'

export const EXPORT_FORMAT = 'orgasm-organization-export'
export const EXPORT_FORMAT_VERSION = 1

export function makeExportService(store: Store, admin: AdminService) {
  return {
    async exportOrganization(orgId: number) {
      const org = await admin.requireOrganization(orgId)
      const [contributors, songs, playlists, nominations, guessSubmissions, guesses, songRatings, playlistRankings] =
        await Promise.all([
          store.contributors.findAllByTenant(orgId),
          store.songs.findAllByTenant(orgId),
          store.playlists.findAllByTenant(orgId),
          store.nominations.findAllByTenant(orgId),
          store.guessSubmissions.findAllByTenant(orgId),
          store.guesses.findAllByTenant(orgId),
          store.songRatings.findAllByTenant(orgId),
          store.playlistRankings.findAllByTenant(orgId),
        ])

      const exportedContributors = contributors.map((c) => ({
        id: formatId('cont', toBigInt(c.id)),
        name: c.name,
        ...(c.email !== undefined && { email: c.email }),
        ...(c.avatarUrl !== undefined && { avatarUrl: c.avatarUrl }),
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        ...(c.deletedAt !== undefined && { deletedAt: c.deletedAt }),
      }))

      const exportedSongs = songs.map((s) => ({
        id: formatId('song', toBigInt(s.id)),
        artist: s.artist,
        name: s.name,
        ...(s.album !== undefined && { album: s.album }),
        ...(s.releaseYear !== undefined && { releaseYear: s.releaseYear }),
        ...(s.url !== undefined && { url: s.url }),
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        ...(s.deletedAt !== undefined && { deletedAt: s.deletedAt }),
      }))

      const exportedPlaylists = playlists.map((p) => ({
        id: formatId('play', toBigInt(p.id)),
        name: p.name,
        ...(p.description !== undefined && { description: p.description }),
        status: p.status,
        ...(p.ratingType !== undefined && { ratingType: p.ratingType }),
        ...(p.leadContributorId !== undefined && { leadContributorId: formatId('cont', toBigInt(p.leadContributorId)) }),
        ...(p.deadline !== undefined && { deadline: p.deadline }),
        ...(p.guessingDeadline !== undefined && { guessingDeadline: p.guessingDeadline }),
        maxNominationsPerContributor: p.maxNominationsPerContributor,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        ...(p.deletedAt !== undefined && { deletedAt: p.deletedAt }),
      }))

      const exportedNominations = nominations.map((n) => ({
        id: formatId('nom', toBigInt(n.id)),
        playlistId: formatId('play', toBigInt(n.playlistId)),
        songId: formatId('song', toBigInt(n.songId)),
        nominatedById: formatId('cont', toBigInt(n.nominatedById)),
        status: n.status,
        createdAt: n.createdAt,
        updatedAt: n.updatedAt,
        ...(n.deletedAt !== undefined && { deletedAt: n.deletedAt }),
      }))

      const exportedGuessSubmissions = guessSubmissions.map((gs) => ({
        id: formatId('gsub', toBigInt(gs.id)),
        playlistId: formatId('play', toBigInt(gs.playlistId)),
        contributorId: formatId('cont', toBigInt(gs.contributorId)),
        createdAt: gs.createdAt,
        updatedAt: gs.updatedAt,
        ...(gs.deletedAt !== undefined && { deletedAt: gs.deletedAt }),
      }))

      const exportedGuesses = guesses.map((g) => ({
        id: formatId('guess', toBigInt(g.id)),
        playlistId: formatId('play', toBigInt(g.playlistId)),
        nominationId: formatId('nom', toBigInt(g.nominationId)),
        guesserId: formatId('cont', toBigInt(g.guesserId)),
        guessedContributorId: formatId('cont', toBigInt(g.guessedContributorId)),
        createdAt: g.createdAt,
      }))

      const exportedSongRatings = songRatings.map((sr) => ({
        id: formatId('rate', toBigInt(sr.id)),
        playlistId: formatId('play', toBigInt(sr.playlistId)),
        contributorId: formatId('cont', toBigInt(sr.contributorId)),
        nominationId: formatId('nom', toBigInt(sr.nominationId)),
        points: sr.points,
        createdAt: sr.createdAt,
        updatedAt: sr.updatedAt,
        ...(sr.deletedAt !== undefined && { deletedAt: sr.deletedAt }),
      }))

      const exportedPlaylistRankings = playlistRankings.map((pr) => ({
        id: formatId('rank', toBigInt(pr.id)),
        playlistId: formatId('play', toBigInt(pr.playlistId)),
        contributorId: formatId('cont', toBigInt(pr.contributorId)),
        rankPosition: pr.rankPosition,
        correctGuesses: pr.correctGuesses,
        totalGuesses: pr.totalGuesses,
        createdAt: pr.createdAt,
        updatedAt: pr.updatedAt,
        ...(pr.deletedAt !== undefined && { deletedAt: pr.deletedAt }),
      }))

      return {
        format: EXPORT_FORMAT,
        formatVersion: EXPORT_FORMAT_VERSION,
        exportedAt: new Date().toISOString(),
        organization: {
          id: org.id,
          slug: org.slug,
          name: org.name,
          ...(org.allowedDomain !== undefined && { allowedDomain: org.allowedDomain }),
        },
        contributors: exportedContributors,
        songs: exportedSongs,
        playlists: exportedPlaylists,
        nominations: exportedNominations,
        guessSubmissions: exportedGuessSubmissions,
        guesses: exportedGuesses,
        songRatings: exportedSongRatings,
        playlistRankings: exportedPlaylistRankings,
        counts: {
          contributors: exportedContributors.length,
          songs: exportedSongs.length,
          playlists: exportedPlaylists.length,
          nominations: exportedNominations.length,
          guessSubmissions: exportedGuessSubmissions.length,
          guesses: exportedGuesses.length,
          songRatings: exportedSongRatings.length,
          playlistRankings: exportedPlaylistRankings.length,
        },
      }
    },
  }
}
