import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import type { Duplex } from 'node:stream'
import { MAX_HTTP_BODY_BYTES } from '@encore/contracts'
import { createLogger, runWithLogContext, type Logger, type LogSink } from './logging/index.ts'
import { config } from './config/index.ts'

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
}

// MU0b: the Web Playback SDK script loads from Spotify's CDN and its embedded player
// runs in an sdk.scdn.co iframe. The parent page itself stays same-origin only: token
// and playback calls go through our own API, so connect-src is not widened (least
// privilege).
// MU0c (issue #163): the Audio Preview Clip tier streams preview audio from Spotify's
// p.scdn.co CDN, so media-src allow-lists exactly that one host. connect-src and the
// rest of the policy are unchanged.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://sdk.scdn.co",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: https://i.scdn.co https://*.scdn.co https://*.spotifycdn.com",
  "connect-src 'self'",
  "media-src 'self' blob: https://p.scdn.co",
  'frame-src https://sdk.scdn.co',
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ')

const permissionsPolicy = 'camera=(), microphone=(), geolocation=(), payment=()'
const strictTransportSecurity = 'max-age=63072000; includeSubDomains; preload'

const REQUEST_ID_HEADER = 'x-request-id'
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/

function resolveRequestId(headerValue: string | string[] | undefined): string {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue
  if (typeof raw === 'string' && REQUEST_ID_PATTERN.test(raw.trim())) {
    return raw.trim()
  }
  return randomUUID()
}

function sanitizeClientIp(req: IncomingMessage): string | undefined {
  const forwarded = req.headers['x-forwarded-for']
  const candidate =
    typeof forwarded === 'string'
      ? forwarded.split(',')[0]?.trim()
      : Array.isArray(forwarded)
        ? forwarded[0]?.trim()
        : req.socket.remoteAddress

  if (!candidate) return undefined

  // Strip brackets and port from IPv4/IPv6 textual forms without keeping the full chain.
  let ip = candidate
  if (ip.startsWith('[')) {
    const end = ip.indexOf(']')
    ip = end >= 0 ? ip.slice(1, end) : ip
  } else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) {
    ip = ip.replace(/:\d+$/, '')
  }

  // Normalise IPv4-mapped IPv6 addresses.
  if (ip.startsWith('::ffff:')) ip = ip.slice('::ffff:'.length)

  return ip || undefined
}

function routePath(url: string | undefined): string {
  if (!url) return '/'
  try {
    return new URL(url, 'http://localhost').pathname
  } catch {
    return url.split('?')[0] || '/'
  }
}

export type CreateEncoreServerOptions = {
  root?: string
  executionTimeoutMs?: number
  // MU1: WebSocket upgrade handling for the party chat transport. Session
  // authentication, membership gating and frame caps live in the upgrade
  // handler; the HTTP security headers and body-limit discipline below are
  // unchanged.
  onUpgrade?: (request: IncomingMessage, socket: Duplex, head: Buffer) => void
  logger?: Logger
  logSink?: LogSink
  service?: string
  env?: string
}

export function createEncoreServer(
  api: (request: Request) => Promise<Response>,
  options: CreateEncoreServerOptions = {},
): Server {
  const root = resolve(options.root ?? 'ui/out')
  const executionTimeoutMs = options.executionTimeoutMs ?? 10000
  const log =
    options.logger ??
    createLogger({
      service: options.service ?? 'encore-api',
      env: options.env ?? config().server.env,
      component: 'http',
      sink: options.logSink,
      format: config().server.logFormat,
      level: config().server.logLevel,
    })

  const server = createServer((req, res) => {
    const started = Date.now()
    const requestId = resolveRequestId(req.headers[REQUEST_ID_HEADER])
    const method = req.method ?? 'GET'
    const route = routePath(req.url)
    const clientIp = sanitizeClientIp(req)

    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Security-Policy', contentSecurityPolicy)
    res.setHeader('Permissions-Policy', permissionsPolicy)
    res.setHeader('X-Request-Id', requestId)

    const isSecure =
      Boolean((req.socket as unknown as { encrypted?: boolean }).encrypted) ||
      req.headers['x-forwarded-proto'] === 'https'
    if (isSecure) {
      res.setHeader('Strict-Transport-Security', strictTransportSecurity)
    }

    const accessFields = () => ({
      method,
      route,
      status: res.statusCode,
      duration_ms: Date.now() - started,
      client_ip: clientIp,
    })

    const fail = (status: number, message?: string) => {
      if (res.headersSent) return
      res.writeHead(status, message ? { 'Content-Type': 'application/json' } : undefined)
      res.end(message ? JSON.stringify({ error: message }) : undefined)
    }

    void runWithLogContext({ request_id: requestId }, async () => {
      try {
        if (!req.url?.startsWith('/') || req.url.startsWith('//')) {
          fail(400)
          log.info('http_request_completed', accessFields())
          return
        }
        const url = new URL('http://localhost' + req.url)
        if (url.pathname.startsWith('/api/')) {
          const headers = new Headers()
          for (const name of [
            'authorization',
            'content-type',
            'cookie',
            'host',
            'origin',
            'referer',
            'sec-fetch-site',
            'x-host-key',
          ]) {
            const value = req.headers[name]
            if (typeof value === 'string') headers.set(name, value)
          }
          headers.set(REQUEST_ID_HEADER, requestId)
          headers.set('x-encore-peer', req.socket.remoteAddress ?? 'local')
          let length = 0
          const chunks: Buffer[] = []
          for await (const chunk of req) {
            length += chunk.length
            if (length > MAX_HTTP_BODY_BYTES) {
              fail(413)
              log.info('http_request_completed', accessFields())
              return
            }
            chunks.push(chunk)
          }
          const effectiveHost = req.headers.host ?? 'localhost'
          const effectiveProto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
          const requestUrl = new URL(`${effectiveProto}://${effectiveHost}${req.url}`)
          try {
            const controller = new AbortController()
            const timeoutId = setTimeout(() => controller.abort(), executionTimeoutMs)
            try {
              const apiPromise = api(
                new Request(requestUrl, {
                  method: req.method,
                  headers,
                  body: length ? Buffer.concat(chunks) : undefined,
                  signal: controller.signal,
                }),
              )
              const timeoutPromise = new Promise<never>((_, reject) => {
                controller.signal.addEventListener('abort', () => {
                  const err = new Error('Gateway Timeout')
                  err.name = 'TimeoutError'
                  reject(err)
                })
              })
              const response = await Promise.race([apiPromise, timeoutPromise])
              clearTimeout(timeoutId)
              const outgoing = Object.fromEntries(response.headers)
              delete outgoing['set-cookie']
              const cookies = response.headers.getSetCookie()
              if (cookies.length) res.setHeader('Set-Cookie', cookies)
              outgoing['x-request-id'] = requestId
              res.writeHead(response.status, outgoing)
              res.end(Buffer.from(await response.arrayBuffer()))
              log.info('http_request_completed', accessFields())
              return
            } finally {
              clearTimeout(timeoutId)
            }
          } catch (apiError: unknown) {
            if ((apiError as Error)?.name === 'TimeoutError') {
              log.error('http_request_failed', {
                ...accessFields(),
                status: 504,
                err: apiError,
                reason: 'timeout',
              })
              fail(504, 'Gateway Timeout')
              return
            }
            log.error('http_request_failed', {
              ...accessFields(),
              status: 500,
              err: apiError,
            })
            fail(500, 'Internal Server Error')
            return
          }
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          fail(405)
          log.info('http_request_completed', accessFields())
          return
        }
        const file = resolve(
          root,
          '.' + (url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)),
        )
        if (!file.startsWith(root + sep) || !types[extname(file)]) {
          fail(404)
          log.info('http_request_completed', accessFields())
          return
        }
        const data = await readFile(file).catch(() => null)
        if (!data) {
          fail(404)
          log.info('http_request_completed', accessFields())
          return
        }
        res.setHeader('Content-Type', types[extname(file)])
        res.end(req.method === 'HEAD' ? undefined : data)
        log.info('http_request_completed', accessFields())
      } catch (err) {
        log.error('http_request_failed', {
          ...accessFields(),
          status: 500,
          err,
        })
        fail(500, 'Internal Server Error')
      }
    })
  })

  // Protect against Slowloris and hanging streams with correct timeout ordering:
  // keepAliveTimeout (5s) < headersTimeout (8s) <= requestTimeout (10s)
  server.keepAliveTimeout = 5000
  server.headersTimeout = 8000
  server.requestTimeout = 10000

  if (options.onUpgrade) server.on('upgrade', options.onUpgrade)

  return server
}
