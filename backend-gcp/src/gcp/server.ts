// HTTP entrypoint on Cloud Run (routing, CORS, token verification, body size limit).
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { log, withRequestLog } from '@supiik/pico-security/log'
import type { AppRequest, AppResponse, makeApp } from '../app.ts'
import type { VerifyUserToken } from './verify.ts'

export const MAX_BODY = 1024 * 1024

export interface ServerDeps {
  app: ReturnType<typeof makeApp>
  verifyToken: VerifyUserToken
  allowedOrigins: string[]
}

function readBody(req: IncomingMessage): Promise<string | null> {
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const onData = (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        req.off('data', onData)
        req.pause()
        resolve(null)
        return
      }
      chunks.push(c)
    }
    req.on('data', onData)
    req.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.once('error', reject)
  })
}

const bearer = (req: IncomingMessage) => req.headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1]

export function createOrgasmServer(d: ServerDeps): Server {
  async function route(req: IncomingMessage, method: string, rawUrl: string): Promise<AppResponse> {
    const headers = Object.fromEntries(
      Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]),
    )
    let parsedUrl: URL
    try {
      parsedUrl = new URL(rawUrl, 'http://localhost')
    } catch {
      return {
        statusCode: 400,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
        body: JSON.stringify({ error: 'bad_request', message: 'Invalid request URL' }),
      }
    }
    const path = parsedUrl.pathname
    const query = Object.fromEntries(parsedUrl.searchParams.entries())
    const token = bearer(req)
    const claims = token ? await d.verifyToken(token) : null

    const rawBody = method === 'GET' || method === 'DELETE' ? null : await readBody(req)
    if (rawBody === null && method !== 'GET' && method !== 'DELETE') {
      req.destroy()
      return {
        statusCode: 413,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', connection: 'close' },
        body: JSON.stringify({ error: 'payload_too_large', message: 'Request body too large' }),
      }
    }
    const appReq: AppRequest = { method, path, query, headers, rawBody: rawBody || null, claims }
    return d.app(appReq)
  }

  const logged = withRequestLog(
    async (event: {
      rawPath: string
      headers: Record<string, string | undefined>
      requestContext: { http: { method: string } }
      req: IncomingMessage
    }) => route(event.req, event.requestContext.http.method, event.req.url ?? event.rawPath),
  )

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const origin = req.headers.origin
    const cors: Record<string, string> =
      origin && d.allowedOrigins.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}
    const method = req.method ?? 'GET'
    if (method === 'OPTIONS') {
      res.writeHead(
        204,
        cors['access-control-allow-origin']
          ? {
              ...cors,
              'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
              'access-control-allow-headers': 'content-type, authorization',
              'access-control-max-age': '3600',
            }
          : {},
      )
      res.end()
      return
    }
    const rawPath = new URL(req.url ?? '/', 'http://localhost').pathname
    const r = await logged(
      { rawPath, headers: req.headers as Record<string, string | undefined>, requestContext: { http: { method } }, req },
      undefined,
    )
    res.writeHead(r.statusCode, { ...r.headers, ...cors })
    res.end(r.body)
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      log.error('request failed', e)
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'internal_error', message: 'Internal server error' }))
    })
  })
  server.headersTimeout = 10_000
  server.requestTimeout = 30_000
  return server
}
