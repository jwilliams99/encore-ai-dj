import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAuth } from './auth.ts'
import { InMemorySignInEventRepository } from './repositories/sign-in-event-repository.ts'
import { json } from './test-utils.ts'

const base = 'https://app.example'

async function handle(auth: ReturnType<typeof createAuth>, request: Request): Promise<Response> {
  const response = await auth.handle(request)
  assert.ok(response)
  return response
}

function cookies(response: Response, name: string) {
  const value = response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith(name + '='))
    ?.split(';')[0]
  return value
}

async function start(auth: ReturnType<typeof createAuth>) {
  const response = await handle(auth, new Request(base + '/api/auth/spotify/start'))
  assert.equal(response.status, 302)
  const location = new URL(response.headers.get('location')!)
  const state = location.searchParams.get('state')!
  const stateCookie = cookies(response, 'encore_oauth_state')!
  return { response, location, state, stateCookie }
}

function callbackRequest(state: string, stateCookie: string, extra = 'code=good') {
  return new Request(
    `${base}/api/auth/spotify/callback?state=${encodeURIComponent(state)}&${extra}`,
    {
      headers: { cookie: stateCookie },
    },
  )
}

test('start redirects to Spotify with PKCE, state and single-scope cookie', async () => {
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    clock: () => 0,
  })
  const { response, location, stateCookie } = await start(auth)
  assert.equal(location.origin, 'https://accounts.spotify.com')
  assert.equal(location.pathname, '/authorize')
  assert.equal(location.searchParams.get('client_id'), 'client-1')
  assert.equal(location.searchParams.get('response_type'), 'code')
  assert.equal(location.searchParams.get('redirect_uri'), base + '/api/auth/spotify/callback')
  assert.equal(
    location.searchParams.get('scope'),
    'user-read-recently-played user-library-read streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state playlist-read-private',
  )
  assert.equal(location.searchParams.get('code_challenge_method'), 'S256')
  assert.match(location.searchParams.get('code_challenge') ?? '', /^[\w-]{43}$/)
  assert.match(location.searchParams.get('state') ?? '', /^[\w-]{32}$/)
  const cookie = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('encore_oauth_state='))
  assert.ok(cookie)
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /SameSite=Lax/)
  assert.match(cookie, /Path=\/api\/auth\/spotify/)
  assert.match(cookie, /Max-Age=600/)
  assert.match(cookie, /Secure/)
  assert.equal(stateCookie.startsWith('encore_oauth_state='), true)
  const session = await handle(auth, new Request(base + '/api/auth/session'))
  assert.deepEqual(await session.json(), { authenticated: false, user: null })
})

test('start is unavailable when Spotify sign-in is not configured', async () => {
  const auth = createAuth({ clientId: '', redirectUri: '', clock: () => 0 })
  const response = await handle(auth, new Request(base + '/api/auth/spotify/start'))
  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { error: 'Spotify sign-in is not configured' })
})

// MU0b: generic OAuth re-consent path for sessions created before any scope expansion.
// It re-runs the current full scope list with show_dialog so Spotify always prompts.
test('reconsent redirects to Spotify with show_dialog and the full current scope list', async () => {
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    clock: () => 0,
  })
  const response = await handle(auth, new Request(base + '/api/auth/spotify/reconsent'))
  assert.equal(response.status, 302)
  const location = new URL(response.headers.get('location')!)
  assert.equal(location.origin, 'https://accounts.spotify.com')
  assert.equal(location.pathname, '/authorize')
  assert.equal(location.searchParams.get('show_dialog'), 'true')
  assert.equal(
    location.searchParams.get('scope'),
    'user-read-recently-played user-library-read streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state playlist-read-private',
  )
  assert.equal(location.searchParams.get('code_challenge_method'), 'S256')
  assert.match(location.searchParams.get('code_challenge') ?? '', /^[\w-]{43}$/)
  assert.match(location.searchParams.get('state') ?? '', /^[\w-]{32}$/)
  assert.ok(cookies(response, 'encore_oauth_state'))
  // Plain sign-in must not force the dialog.
  const start = await handle(auth, new Request(base + '/api/auth/spotify/start'))
  const startLocation = new URL(start.headers.get('location')!)
  assert.equal(startLocation.searchParams.get('show_dialog'), null)
})

test('reconsent is unavailable when Spotify sign-in is not configured', async () => {
  const auth = createAuth({ clientId: '', redirectUri: '', clock: () => 0 })
  const response = await handle(auth, new Request(base + '/api/auth/spotify/reconsent'))
  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { error: 'Spotify sign-in is not configured' })
})

test('reconsent completes through the callback and issues a fresh session for the same account', async () => {
  let tokenCalls = 0
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === 'https://accounts.spotify.com/api/token') {
      tokenCalls++
      const body = new URLSearchParams(String(init?.body))
      if (body.get('grant_type') === 'authorization_code') {
        return json({
          access_token: 'access-reconsented',
          refresh_token: 'refresh-reconsented',
          expires_in: 3600,
        })
      }
      return json({ error: 'refresh failed' }, 400)
    }
    if (String(input) === 'https://api.spotify.com/v1/me') {
      return json({ id: 'spotify-user-1', display_name: 'Alex' })
    }
    throw new Error('unexpected URL ' + String(input))
  }) as typeof fetch
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher,
    clock: () => 1000,
  })
  // An existing session created before the scope expansion.
  const firstStart = await start(auth)
  const firstCallback = await handle(
    auth,
    callbackRequest(firstStart.state, firstStart.stateCookie),
  )
  const oldCookie = cookies(firstCallback, 'encore_session')!
  assert.ok(oldCookie)
  // The account re-consents through the dedicated path.
  const response = await handle(auth, new Request(base + '/api/auth/spotify/reconsent'))
  const location = new URL(response.headers.get('location')!)
  const state = location.searchParams.get('state')!
  const stateCookie = cookies(response, 'encore_oauth_state')!
  const callback = await handle(auth, callbackRequest(state, stateCookie))
  assert.equal(callback.status, 302)
  assert.equal(callback.headers.get('location'), '/')
  const newCookie = cookies(callback, 'encore_session')!
  assert.ok(newCookie)
  assert.notEqual(newCookie, oldCookie, 're-consent issues a fresh session key')
  // The fresh session resolves to the same account and carries the re-consented token.
  const account = await auth.current(
    new Request(base + '/api/x', { headers: { cookie: newCookie } }),
  )
  assert.equal(account?.name, 'Alex')
  assert.equal(
    await auth.accessToken(new Request(base + '/api/x', { headers: { cookie: newCookie } })),
    'access-reconsented',
  )
  assert.equal(tokenCalls, 2)
})

test('callback rejects missing, mismatched, expired and denied states', async () => {
  let now = 0
  let fetches = 0
  const fetcher = (async () => {
    fetches++
    throw new Error('should not be called')
  }) as typeof fetch
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher,
    clock: () => now,
  })
  const { state, stateCookie } = await start(auth)

  const missing = await handle(
    auth,
    new Request(`${base}/api/auth/spotify/callback?code=x`, { headers: { cookie: stateCookie } }),
  )
  assert.equal(missing.status, 302)
  assert.equal(missing.headers.get('location'), '/?auth=invalid')

  const mismatched = await handle(auth, callbackRequest(state, 'encore_oauth_state=wrong'))
  assert.equal(mismatched.headers.get('location'), '/?auth=invalid')

  const noCookie = await handle(auth, callbackRequest(state, ''))
  assert.equal(noCookie.headers.get('location'), '/?auth=invalid')

  const { state: secondState, stateCookie: secondCookie } = await start(auth)
  const denied = await handle(
    auth,
    callbackRequest(secondState, secondCookie, 'error=access_denied'),
  )
  assert.equal(denied.headers.get('location'), '/?auth=denied')

  const { state: thirdState, stateCookie: thirdCookie } = await start(auth)
  now = 600001
  const expired = await handle(auth, callbackRequest(thirdState, thirdCookie))
  assert.equal(expired.headers.get('location'), '/?auth=invalid')
  assert.equal(fetches, 0)
  for (const response of [missing, mismatched, noCookie, denied, expired]) {
    assert.equal(cookies(response, 'encore_session'), undefined)
  }
})

test('successful callback creates account and session, then logout invalidates it', async () => {
  let tokenBody = ''
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === 'https://accounts.spotify.com/api/token') {
      tokenBody = String(init?.body)
      return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
    }
    if (String(input) === 'https://api.spotify.com/v1/me') {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer access-1')
      return json({ id: 'spotify-user-1', display_name: 'Alex' })
    }
    throw new Error('unexpected URL ' + String(input))
  }) as typeof fetch
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher,
    clock: () => 1000,
  })
  const { state, stateCookie } = await start(auth)
  const callback = await handle(auth, callbackRequest(state, stateCookie))
  assert.equal(callback.status, 302)
  assert.equal(callback.headers.get('location'), '/')
  const params = new URLSearchParams(tokenBody)
  assert.equal(params.get('grant_type'), 'authorization_code')
  assert.equal(params.get('code'), 'good')
  assert.equal(params.get('redirect_uri'), base + '/api/auth/spotify/callback')
  assert.equal(params.get('client_id'), 'client-1')
  assert.match(params.get('code_verifier') ?? '', /^[\w-]{43}$/)
  const sessionCookie = cookies(callback, 'encore_session')
  assert.ok(sessionCookie)
  const setCookies = callback.headers.getSetCookie()
  assert.ok(
    setCookies.some(
      (value) => value.startsWith('encore_oauth_state=;') && value.includes('Max-Age=0'),
    ),
  )
  const rawSession = setCookies.find((value) => value.startsWith('encore_session='))!
  assert.match(rawSession, /HttpOnly/)
  assert.match(rawSession, /SameSite=Lax/)
  assert.match(rawSession, /Path=\//)
  assert.match(rawSession, /Secure/)

  const session = await handle(
    auth,
    new Request(base + '/api/auth/session', { headers: { cookie: sessionCookie } }),
  )
  const info = await session.json()
  assert.equal(info.authenticated, true)
  assert.equal(info.user.name, 'Alex')
  assert.equal(typeof info.user.id, 'string')
  assert.equal(
    (await auth.current(new Request(base + '/api/none', { headers: { cookie: sessionCookie } })))
      ?.name,
    'Alex',
  )

  const logout = await handle(
    auth,
    new Request(base + '/api/auth/logout', { method: 'POST', headers: { cookie: sessionCookie } }),
  )
  assert.equal(logout.status, 204)
  assert.equal(
    await auth.current(new Request(base + '/api/none', { headers: { cookie: sessionCookie } })),
    null,
  )
  const after = await handle(
    auth,
    new Request(base + '/api/auth/session', { headers: { cookie: sessionCookie } }),
  )
  assert.deepEqual(await after.json(), { authenticated: false, user: null })
})

test('callback maps token, profile and provider failures to auth states', async () => {
  const scenarios: Array<{ name: string; fetcher: typeof fetch; location: string }> = [
    {
      name: 'missing refresh token',
      fetcher: (async () => json({ access_token: 'a', expires_in: 3600 })) as typeof fetch,
      location: '/?auth=failed',
    },
    {
      name: 'not allowed profile',
      fetcher: (async (input: RequestInfo | URL) =>
        String(input).includes('/token')
          ? json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 })
          : json({ error: 'forbidden' }, 403)) as typeof fetch,
      location: '/?auth=not-allowed',
    },
    {
      name: 'profile error',
      fetcher: (async (input: RequestInfo | URL) =>
        String(input).includes('/token')
          ? json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 })
          : json({ error: 'boom' }, 500)) as typeof fetch,
      location: '/?auth=failed',
    },
    {
      name: 'missing profile id',
      fetcher: (async (input: RequestInfo | URL) =>
        String(input).includes('/token')
          ? json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 })
          : json({ display_name: 'No Id' })) as typeof fetch,
      location: '/?auth=failed',
    },
    {
      name: 'network throw',
      fetcher: (async () => {
        throw new DOMException('timed out', 'TimeoutError')
      }) as typeof fetch,
      location: '/?auth=failed',
    },
  ]
  for (const scenario of scenarios) {
    const auth = createAuth({
      clientId: 'client-1',
      redirectUri: base + '/api/auth/spotify/callback',
      fetcher: scenario.fetcher,
      clock: () => 0,
    })
    const { state, stateCookie } = await start(auth)
    const response = await handle(auth, callbackRequest(state, stateCookie))
    assert.equal(response.headers.get('location'), scenario.location, scenario.name)
    assert.equal(cookies(response, 'encore_session'), undefined, scenario.name)
  }
})

test('accessToken refreshes expiring tokens and fails closed when refresh fails', async () => {
  let now = 0
  let refreshCalls = 0
  let refreshBody = ''
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === 'https://accounts.spotify.com/api/token') {
      const body = new URLSearchParams(String(init?.body))
      if (body.get('grant_type') === 'authorization_code') {
        return json({ access_token: 'a1', refresh_token: 'r1', expires_in: 30 })
      }
      refreshCalls++
      refreshBody = String(init?.body)
      if (refreshCalls === 1) return json({ access_token: 'a2', expires_in: 3600 })
      return json({ error: 'invalid' }, 400)
    }
    return json({ id: 'sp-1', display_name: 'Alex' })
  }) as typeof fetch
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher,
    clock: () => now,
  })
  const { state, stateCookie } = await start(auth)
  const callback = await handle(auth, callbackRequest(state, stateCookie))
  const sessionCookie = cookies(callback, 'encore_session')!
  const request = new Request(base + '/api/data', { headers: { cookie: sessionCookie } })

  const refreshed = await auth.accessToken(request)
  assert.equal(refreshed, 'a2')
  assert.equal(refreshCalls, 1)
  assert.equal(new URLSearchParams(refreshBody).get('grant_type'), 'refresh_token')
  assert.equal(new URLSearchParams(refreshBody).get('refresh_token'), 'r1')
  assert.equal(new URLSearchParams(refreshBody).get('client_id'), 'client-1')

  assert.equal(await auth.accessToken(request), 'a2')
  assert.equal(refreshCalls, 1)

  now = 3600 * 1000 + 61000
  assert.equal(await auth.accessToken(request), null)
  assert.equal(refreshCalls, 2)
  assert.equal(await auth.accessToken(new Request(base + '/api/data')), null)
})

test('accessToken coalesces concurrent refresh calls into a single provider exchange', async () => {
  const now = 0
  let refreshCalls = 0
  let resolveToken: ((value: Response) => void) | undefined
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === 'https://accounts.spotify.com/api/token') {
      const body = new URLSearchParams(String(init?.body))
      if (body.get('grant_type') === 'authorization_code') {
        return json({ access_token: 'init-access', refresh_token: 'init-refresh', expires_in: 30 })
      }
      refreshCalls++
      return new Promise<Response>((resolve) => {
        resolveToken = resolve
      })
    }
    return json({ id: 'sp-conc-1', display_name: 'Concurrent User' })
  }) as typeof fetch

  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher,
    clock: () => now,
  })

  const { state, stateCookie } = await start(auth)
  const callback = await handle(auth, callbackRequest(state, stateCookie))
  const sessionCookie = cookies(callback, 'encore_session')!
  const req1 = new Request(base + '/api/test1', { headers: { cookie: sessionCookie } })
  const req2 = new Request(base + '/api/test2', { headers: { cookie: sessionCookie } })
  const req3 = new Request(base + '/api/test3', { headers: { cookie: sessionCookie } })

  // Trigger 3 simultaneous token requests on the expired token
  const p1 = auth.accessToken(req1)
  const p2 = auth.accessToken(req2)
  const p3 = auth.accessToken(req3)

  // Give microtasks time to execute; only 1 fetcher call should have been initiated
  await new Promise((r) => setImmediate(r))
  assert.equal(refreshCalls, 1, 'Only one refresh network request should be dispatched')
  assert.ok(resolveToken, 'resolveToken callback must be captured')

  // Resolve the single in-flight refresh
  resolveToken!(json({ access_token: 'coalesced-access', expires_in: 3600 }))

  const [t1, t2, t3] = await Promise.all([p1, p2, p3])
  assert.equal(t1, 'coalesced-access')
  assert.equal(t2, 'coalesced-access')
  assert.equal(t3, 'coalesced-access')
  assert.equal(refreshCalls, 1, 'Total refresh network requests must remain 1')
})

test('start and callback sweep expired sessions from memory', async () => {
  let now = 1000
  const fetcher = (async (input: RequestInfo | URL) => {
    if (String(input) === 'https://accounts.spotify.com/api/token') {
      return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
    }
    return json({ id: 'spotify-user-1', display_name: 'Alex' })
  }) as typeof fetch
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher,
    clock: () => now,
  })
  const { state, stateCookie } = await start(auth)
  const callback = await handle(auth, callbackRequest(state, stateCookie))
  const sessionCookie = cookies(callback, 'encore_session')!
  assert.ok(sessionCookie)

  now += 4 * 60 * 60 * 1000 + 1000
  await start(auth)
  const sessionCheck = await handle(
    auth,
    new Request(base + '/api/auth/session', { headers: { cookie: sessionCookie } }),
  )
  assert.deepEqual(await sessionCheck.json(), { authenticated: false, user: null })
})

test('there is no demo sign-in: /api/auth/demo creates no session', async () => {
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
  })
  const response = await auth.handle(new Request(base + '/api/auth/demo', { method: 'POST' }))
  assert.equal(response, null, 'the auth handler does not answer /api/auth/demo')
})

test('start does not lock out sign-in after 200 requests (no DoS cap)', async () => {
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    clock: () => 1000,
  })
  for (let i = 0; i < 205; i++) {
    const response = await handle(auth, new Request(base + '/api/auth/spotify/start'))
    assert.equal(
      response.status,
      302,
      `Request ${i + 1} should succeed and redirect without 429 DoS`,
    )
  }
})

test('session response exposes only id and name, never spotifyId', async () => {
  const fetcher = (async (input: RequestInfo | URL) => {
    if (String(input) === 'https://accounts.spotify.com/api/token') {
      return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
    }
    return json({ id: 'spotify-user-1', display_name: 'Alex' })
  }) as typeof fetch
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher,
    clock: () => 1000,
  })
  const { state, stateCookie } = await start(auth)
  const callback = await handle(auth, callbackRequest(state, stateCookie))
  const sessionCookie = cookies(callback, 'encore_session')!
  assert.ok(sessionCookie)

  const session = await handle(
    auth,
    new Request(base + '/api/auth/session', { headers: { cookie: sessionCookie } }),
  )
  const info = await session.json()
  assert.equal(info.authenticated, true)
  assert.equal(info.user.name, 'Alex')
  assert.equal(typeof info.user.id, 'string')
  // Data minimisation: the client-facing payload must not leak the provider identifier
  assert.equal('spotifyId' in info.user, false)
  assert.deepEqual(Object.keys(info.user).sort(), ['id', 'name'])
})

function signInFetcher() {
  return (async (input: RequestInfo | URL) => {
    if (String(input) === 'https://accounts.spotify.com/api/token')
      return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
    if (String(input) === 'https://api.spotify.com/v1/me')
      return json({ id: 'spotify-user-1', display_name: 'Alex' })
    throw new Error('unexpected URL ' + String(input))
  }) as typeof fetch
}

test('a successful sign-in is kept as telemetry; a refused one is not', async () => {
  const signIns = new InMemorySignInEventRepository()
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher: signInFetcher(),
    clock: () => 1000,
    signInEventRepo: signIns,
  })
  const denied = await start(auth)
  await handle(auth, callbackRequest(denied.state, denied.stateCookie, 'error=access_denied'))
  assert.equal((await signIns.all()).length, 0, 'a denied sign-in records nothing')

  const { state, stateCookie } = await start(auth)
  const callback = await handle(auth, callbackRequest(state, stateCookie))
  const account = await auth.current(
    new Request(base + '/api/x', { headers: { cookie: cookies(callback, 'encore_session')! } }),
  )
  const events = await signIns.all()
  assert.equal(events.length, 1)
  assert.equal(events[0].accountId, account?.id)
  assert.equal(events[0].provider, 'spotify')
})

test('a failing telemetry store never blocks sign-in', async () => {
  const warnings: string[] = []
  const auth = createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher: signInFetcher(),
    clock: () => 1000,
    signInEventRepo: {
      record: async () => {
        throw new Error('telemetry store down')
      },
      all: async () => [],
    },
    onTelemetryFailure: (message) => warnings.push(message),
  })
  const { state, stateCookie } = await start(auth)
  const callback = await handle(auth, callbackRequest(state, stateCookie))
  assert.equal(callback.headers.get('location'), '/')
  assert.ok(cookies(callback, 'encore_session'))
  assert.deepEqual(warnings, ['telemetry store down'])
})

// Phase 13 MU3: an invitation posted with the sign-in start is held with the
// pending OAuth state, so the callback can admit the guest even when Spotify
// returns them in a new tab without the page's tab storage.
const INVITE = 'i'.repeat(32)

function signedInFetcher() {
  return (async (input: RequestInfo | URL) => {
    if (String(input) === 'https://accounts.spotify.com/api/token')
      return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 })
    if (String(input) === 'https://api.spotify.com/v1/me')
      return json({ id: 'spotify-guest', display_name: 'Guest' })
    throw new Error('unexpected URL ' + String(input))
  }) as typeof fetch
}

function inviteAuth() {
  return createAuth({
    clientId: 'client-1',
    redirectUri: base + '/api/auth/spotify/callback',
    fetcher: signedInFetcher(),
    clock: () => 1000,
  })
}

// The page posts the invite with a background request (the content security
// policy's form-action 'self' blocks a form whose redirect leaves the site),
// then navigates to the Spotify address the server returns.
async function startWithInvite(auth: ReturnType<typeof createAuth>, invite: string, origin = base) {
  return handle(
    auth,
    new Request(base + '/api/auth/spotify/start', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ invite }),
    }),
  )
}

async function stateOf(response: Response) {
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const { url } = (await response.clone().json()) as { url: string }
  const state = new URL(url).searchParams.get('state')!
  return { state, stateCookie: cookies(response, 'encore_oauth_state')!, url }
}

test('an invitation posted with the sign-in start admits the guest at the callback', async () => {
  const auth = inviteAuth()
  const started = await startWithInvite(auth, INVITE)
  const { state, stateCookie, url } = await stateOf(started)
  assert.equal(new URL(url).origin, 'https://accounts.spotify.com', 'the page navigates to Spotify')
  const admitted: [string, string][] = []
  const callback = await auth.handle(callbackRequest(state, stateCookie), {
    admit: async (accountId, invite) => {
      admitted.push([accountId, invite])
      return 'room-1'
    },
  })
  assert.equal(callback?.status, 302)
  assert.equal(callback?.headers.get('location'), '/?joined=room-1')
  assert.equal(admitted.length, 1)
  assert.equal(admitted[0][1], INVITE)
  assert.ok(cookies(callback!, 'encore_session'), 'the guest is signed in')
  for (const response of [started, callback!]) {
    const visible = [
      response.headers.get('location') ?? '',
      await response.clone().text(),
      ...response.headers.getSetCookie(),
    ]
    assert.ok(
      visible.every((value) => !value.includes(INVITE)),
      'the invitation never reaches a URL or cookie',
    )
  }
})

test('an invitation refused at the callback signs the guest in and says the invite is invalid', async () => {
  const auth = inviteAuth()
  const { state, stateCookie } = await stateOf(await startWithInvite(auth, INVITE))
  const callback = await auth.handle(callbackRequest(state, stateCookie), {
    admit: async () => null,
  })
  assert.equal(callback?.headers.get('location'), '/?invite=invalid')
  assert.ok(cookies(callback!, 'encore_session'), 'still signed in')
})

// A new tab must still show the invalid-invitation message, never open the
// account's own room (P13.3 validation boundary).
test('a malformed posted invitation is never admitted and returns as invalid', async () => {
  const auth = inviteAuth()
  const { state, stateCookie } = await stateOf(await startWithInvite(auth, 'not-a-token'))
  let asked = false
  const callback = await auth.handle(callbackRequest(state, stateCookie), {
    admit: async () => {
      asked = true
      return 'room-1'
    },
  })
  assert.equal(callback?.headers.get('location'), '/?invite=invalid')
  assert.equal(asked, false)
})

test('a sign-in start posted from another site is refused', async () => {
  const response = await startWithInvite(inviteAuth(), INVITE, 'https://evil.example')
  assert.equal(response.status, 403)
  assert.equal(cookies(response, 'encore_oauth_state'), undefined)
})

test('a failed sign-in never admits the held invitation', async () => {
  const auth = inviteAuth()
  const { state, stateCookie } = await stateOf(await startWithInvite(auth, INVITE))
  let asked = false
  const admit = async () => {
    asked = true
    return 'room-1'
  }
  const denied = await auth.handle(callbackRequest(state, stateCookie, 'error=access_denied'), {
    admit,
  })
  assert.equal(denied?.headers.get('location'), '/?auth=denied')
  // The state is single-use: a retry with it is invalid and admits nothing.
  const replay = await auth.handle(callbackRequest(state, stateCookie), { admit })
  assert.equal(replay?.headers.get('location'), '/?auth=invalid')
  assert.equal(asked, false)
})

test('a failure while admitting the invitation never fails the sign-in', async () => {
  const auth = inviteAuth()
  const started = await startWithInvite(auth, INVITE)
  const { state, stateCookie, url } = await stateOf(started)
  const { attempt } = await started.json()
  const callback = await auth.handle(callbackRequest(state, stateCookie), {
    admit: async () => {
      throw new Error('database unavailable')
    },
  })
  // Signed in, and told the admission failed: never plain home, where a new
  // tab would open the account's own room instead of the invited one.
  assert.equal(callback?.status, 302)
  assert.match(attempt, /^[a-f0-9-]{36}$/)
  assert.ok(!url.includes(attempt))
  assert.equal(callback?.headers.get('location'), '/?invite=failed#attempt=' + attempt)
  const another = await startWithInvite(auth, INVITE)
  assert.notEqual((await another.json()).attempt, attempt, 'each attempt is distinct')
  assert.ok(cookies(callback!, 'encore_session'))
})

// #386: a held invitation never survives a callback that fails the state
// cookie check (another browser, or a forged return).
test('a callback without the sign-in cookie admits nothing, even with an invitation held', async () => {
  const auth = inviteAuth()
  const { state } = await stateOf(await startWithInvite(auth, INVITE))
  let asked = false
  const callback = await auth.handle(callbackRequest(state, 'encore_oauth_state=other'), {
    admit: async () => {
      asked = true
      return 'room-1'
    },
  })
  assert.equal(callback?.headers.get('location'), '/?auth=invalid')
  assert.equal(cookies(callback!, 'encore_session'), undefined)
  assert.equal(asked, false)
})
