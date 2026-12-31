import { createHash, randomUUID } from 'node:crypto'
import {
  type Account,
  type AccountRepository,
  InMemoryAccountRepository,
} from './repositories/account-repository.ts'
import {
  type SessionRepository,
  hashSessionKey,
  InMemorySessionRepository,
} from './repositories/session-repository.ts'
import {
  randomBase64Url,
  readCookie,
  redirectResponse,
  buildStateCookie,
  prunePendingStates,
} from './oauth.ts'
import { INVITATION_TOKEN_PATTERN } from '@encore/contracts'
import { config } from './config/index.ts'
import {
  InMemorySignInEventRepository,
  type SignInEventRepository,
} from './repositories/sign-in-event-repository.ts'

export type { Account }
// invite: a room invitation the guest started sign-in with (phase 13 MU3),
// admitted at the callback so a return in a new tab still joins the room;
// null when the posted invitation was malformed, so the return says so.
// A retry identifier grants no access and is independent of the OAuth state.
type HeldInvite = { invite: string | null; attempt: string }
type Pending = { verifier: string; expires: number; held?: HeldInvite }
export type AuthHooks = {
  // Re-validates the invitation and admits the account; the room id, or null
  // when the invitation is malformed, expired, revoked or replaced.
  admit?: (accountId: string, invite: string) => Promise<string | null>
}
type SpotifyToken = { access_token: string; refresh_token?: string; expires_in: number }

const json = (value: unknown, status = 200) => Response.json(value, { status })

export function isTrustedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')
  const referer = request.headers.get('referer')
  const secFetchSite = request.headers.get('sec-fetch-site')

  // If Sec-Fetch-Site is explicit same-origin, accept
  if (secFetchSite === 'same-origin') return true

  // If Origin header is present, it must match the request host
  if (origin) {
    try {
      const originUrl = new URL(origin)
      const requestUrl = new URL(request.url)
      return originUrl.host === requestUrl.host
    } catch {
      return false
    }
  }

  // If Referer header is present, its host must match the request host
  if (referer) {
    try {
      const refererUrl = new URL(referer)
      const requestUrl = new URL(request.url)
      return refererUrl.host === requestUrl.host
    } catch {
      return false
    }
  }

  // Lenient fallback for direct non-browser requests (e2e/test harnesses without origin header)
  return true
}

// The invitation a guest posted with the sign-in start, or null when it is
// malformed (only that fact is kept, never the malformed text).
async function postedInvite(request: Request): Promise<string | null> {
  const body: unknown = await request.json().catch(() => null)
  const invite = body && typeof body === 'object' ? (body as { invite?: unknown }).invite : null
  return typeof invite === 'string' && INVITATION_TOKEN_PATTERN.test(invite) ? invite : null
}

// The page navigates to Spotify itself: a form post redirected to another
// origin is blocked by the content security policy's form-action 'self'.
function authoriseAddress(url: string, cookie: string, attempt: string): Response {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  headers.append('Set-Cookie', cookie)
  return new Response(JSON.stringify({ url, attempt }), { status: 200, headers })
}

// Where the callback sends the browser: the room the held invitation admitted
// the account to (its id grants nothing without membership), the invalid
// invitation message, the failed admission message, or home.
async function admitHeldInvite(
  accountId: string,
  held: HeldInvite | undefined,
  { admit }: AuthHooks,
): Promise<string> {
  if (!held) return '/'
  if (!held.invite) return '/?invite=invalid'
  // Only the originating attempt may retry. The fragment never goes to
  // Spotify or the HTTP server when the page loads.
  const roomId = await admit?.(accountId, held.invite).catch(() => undefined)
  if (roomId === undefined) return '/?invite=failed#attempt=' + held.attempt
  return roomId ? `/?joined=${encodeURIComponent(roomId)}` : '/?invite=invalid'
}

export function createAuth(options: {
  clientId: string
  redirectUri: string
  authorizeUrl?: string
  fetcher?: typeof fetch
  clock?: () => number
  accountRepo?: AccountRepository
  sessionRepo?: SessionRepository
  /** Invoked after a Spotify account upsert so callers can seed defaults. */
  onAccountReady?: (account: Account) => Promise<void> | void
  /** Each successful sign-in is kept as telemetry; sessions are not. */
  signInEventRepo?: SignInEventRepository
  /** Telemetry never fails sign-in: a failed write is reported here. */
  onTelemetryFailure?: (message: string) => void
}) {
  const {
    clientId,
    redirectUri,
    authorizeUrl = `${config().providers.spotifyAccountsBase}/authorize`,
    fetcher = fetch,
    clock = Date.now,
    onAccountReady,
    onTelemetryFailure = () => {},
  } = options
  const signInEventRepo = options.signInEventRepo ?? new InMemorySignInEventRepository()
  const recordSignIn = async (accountId: string) => {
    try {
      await signInEventRepo.record({ accountId, provider: 'spotify' })
    } catch (err) {
      onTelemetryFailure((err as Error).message)
    }
  }
  const accountRepo = options.accountRepo ?? new InMemoryAccountRepository()
  const sessionRepo = options.sessionRepo ?? new InMemorySessionRepository(accountRepo)
  const notifyAccountReady = async (account: Account) => {
    if (!onAccountReady) return
    try {
      await onAccountReady(account)
    } catch {
      // Isolate optional post-login hooks from the auth flow.
    }
  }
  const secure = redirectUri.startsWith('https://')
  const pending = new Map<string, Pending>()
  const inFlightRefreshes = new Map<string, Promise<string | null>>()
  const stateCookie = (value: string, maxAge: number) =>
    buildStateCookie({
      name: 'encore_oauth_state',
      value,
      maxAge,
      path: '/api/auth/spotify',
      secure,
    })
  const sessionCookie = (value: string, maxAge: number) =>
    buildStateCookie({
      name: 'encore_session',
      value,
      maxAge,
      path: '/',
      secure,
    })
  const readSession = async (request: Request) => {
    const key = readCookie(request, 'encore_session')
    if (!key) return null
    const session = await sessionRepo.find(key, clock())
    if (!session) return null
    return { ...session, key }
  }
  async function tokenRequest(body: URLSearchParams): Promise<SpotifyToken | null> {
    try {
      const response = await fetcher(`${config().providers.spotifyAccountsBase}/api/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(config().providers.timeoutMs),
      })
      if (!response.ok) return null
      const value = (await response.json()) as Partial<SpotifyToken>
      if (
        typeof value.access_token !== 'string' ||
        typeof value.expires_in !== 'number' ||
        value.expires_in <= 0
      )
        return null
      return value as SpotifyToken
    } catch {
      return null
    }
  }
  async function accessToken(request: Request): Promise<string | null> {
    const session = await readSession(request)
    if (!session) return null
    if (session.tokenExpires > clock() + 60000) return session.access
    if (!session.refresh) return null

    const existingPromise = inFlightRefreshes.get(session.key)
    if (existingPromise) return existingPromise

    const refreshPromise = (async () => {
      try {
        const token = await tokenRequest(
          new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: session.refresh,
            client_id: clientId,
          }),
        )
        if (!token) return null
        const newAccess = token.access_token
        const newRefresh = token.refresh_token ?? session.refresh
        const newTokenExpires = clock() + token.expires_in * 1000
        await sessionRepo.updateTokens(session.key, newAccess, newRefresh, newTokenExpires)
        return newAccess
      } finally {
        inFlightRefreshes.delete(session.key)
      }
    })()

    inFlightRefreshes.set(session.key, refreshPromise)
    return refreshPromise
  }
  async function handle(request: Request, hooks: AuthHooks = {}): Promise<Response | null> {
    const url = new URL(request.url)
    const path = url.pathname
    if (path === '/api/auth/session' && request.method === 'GET') {
      const session = await readSession(request)
      // Data minimisation: the client-facing payload carries only id and name;
      // spotifyId stays server-side (issue #10)
      return json({
        authenticated: !!session,
        user: session ? { id: session.account.id, name: session.account.name } : null,
      })
    }
    const startWithInvite = path === '/api/auth/spotify/start' && request.method === 'POST'
    if (
      ((path === '/api/auth/spotify/start' || path === '/api/auth/spotify/reconsent') &&
        request.method === 'GET') ||
      startWithInvite
    ) {
      // A guest with an invitation posts it from the page in a background
      // request, so the token never appears in a URL; only this site may.
      if (startWithInvite && !isTrustedOrigin(request))
        return json({ error: 'Untrusted request origin' }, 403)
      if (!clientId || !redirectUri)
        return json({ error: 'Spotify sign-in is not configured' }, 503)
      const now = clock()
      prunePendingStates(pending, now, 1000)
      await sessionRepo.sweepExpired(now)
      const state = randomBase64Url(24),
        verifier = randomBase64Url()
      const held = startWithInvite
        ? { invite: await postedInvite(request), attempt: randomUUID() }
        : undefined
      pending.set(state, {
        verifier,
        expires: clock() + 600000,
        held,
      })
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      const authorise = new URL(authorizeUrl)
      for (const [key, value] of Object.entries({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        state,
        // MU0d adds playlist-read-private so accounts can browse and seed
        // rooms from their own Spotify playlists; the re-consent path shares
        // this scope string with sessions granted before the expansion.
        scope:
          'user-read-recently-played user-library-read streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state playlist-read-private',
        code_challenge_method: 'S256',
        code_challenge: challenge,
      }))
        authorise.searchParams.set(key, value)
      // MU0b: re-consent re-runs the current full scope list with show_dialog so
      // Spotify always prompts, even for sessions created before a scope expansion.
      if (path === '/api/auth/spotify/reconsent') authorise.searchParams.set('show_dialog', 'true')
      if (held) return authoriseAddress(authorise.toString(), stateCookie(state, 600), held.attempt)
      return redirectResponse(authorise.toString(), [stateCookie(state, 600)])
    }
    if (path === '/api/auth/spotify/callback' && request.method === 'GET') {
      const state = url.searchParams.get('state')
      const saved = state && pending.get(state)
      if (state) pending.delete(state)
      const cleared = stateCookie('', 0)
      if (
        !state ||
        readCookie(request, 'encore_oauth_state') !== state ||
        !saved ||
        saved.expires <= clock()
      )
        return redirectResponse('/?auth=invalid', [cleared])
      if (url.searchParams.has('error')) return redirectResponse('/?auth=denied', [cleared])
      const code = url.searchParams.get('code')
      if (!code) return redirectResponse('/?auth=invalid', [cleared])
      const token = await tokenRequest(
        new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: clientId,
          code_verifier: saved.verifier,
        }),
      )
      if (!token?.refresh_token) return redirectResponse('/?auth=failed', [cleared])
      let profile: unknown
      try {
        const response = await fetcher(`${config().providers.spotifyApiBase}/v1/me`, {
          headers: { authorization: `Bearer ${token.access_token}` },
          signal: AbortSignal.timeout(config().providers.timeoutMs),
        })
        if (response.status === 403) return redirectResponse('/?auth=not-allowed', [cleared])
        if (!response.ok) return redirectResponse('/?auth=failed', [cleared])
        profile = await response.json()
      } catch {
        return redirectResponse('/?auth=failed', [cleared])
      }
      if (
        !profile ||
        typeof profile !== 'object' ||
        !('id' in profile) ||
        typeof profile.id !== 'string' ||
        !profile.id
      )
        return redirectResponse('/?auth=failed', [cleared])
      const name =
        'display_name' in profile &&
        typeof profile.display_name === 'string' &&
        profile.display_name
          ? profile.display_name
          : 'Music fan'
      const account = await accountRepo.upsertBySpotifyId(profile.id, name)
      await notifyAccountReady(account)
      const now = clock()
      await sessionRepo.sweepExpired(now)
      const key = randomBase64Url()
      await sessionRepo.create(key, {
        accountId: account.id,
        expires: now + config().auth.sessionTtlMs,
        access: token.access_token,
        refresh: token.refresh_token,
        tokenExpires: now + token.expires_in * 1000,
      })
      await recordSignIn(account.id)
      const landing = await admitHeldInvite(account.id, saved.held, hooks)
      return redirectResponse(landing, [
        cleared,
        sessionCookie(key, Math.floor(config().auth.sessionTtlMs / 1000)),
      ])
    }
    if (path === '/api/auth/logout' && request.method === 'POST') {
      if (!isTrustedOrigin(request)) return json({ error: 'Untrusted request origin' }, 403)
      const key = readCookie(request, 'encore_session')
      if (key) await sessionRepo.delete(key)
      return new Response(null, { status: 204, headers: { 'Set-Cookie': sessionCookie('', 0) } })
    }
    return null
  }
  return {
    handle,
    current: async (request: Request) => (await readSession(request))?.account ?? null,
    // Long-lived connections must not retain the upgrade cookie or provider tokens.
    bindSession: async (request: Request) => {
      const session = await readSession(request)
      if (!session) return null
      const { account } = session
      const digest = hashSessionKey(session.key)
      return { account, isActive: () => sessionRepo.isActive(digest, account.id, clock()) }
    },
    accessToken,
  }
}
export type Auth = Pick<ReturnType<typeof createAuth>, 'handle' | 'current' | 'accessToken'>
