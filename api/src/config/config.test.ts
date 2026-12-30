import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import {
  CHAT_RATE_LIMIT_PER_MINUTE,
  MAX_CUSTOM_DJS_PER_ACCOUNT,
  MAX_OPERATOR_PROMPT_LENGTH,
  SPOTIFY_SEARCH_MAX_LIMIT,
} from '@encore/contracts'
import { defaultConfig } from './defaults.ts'
import { ConfigError, DEFAULT_CONFIG_FILE, ENV_ALIASES, envNameFor, loadConfig } from './load.ts'
import {
  config,
  configSources,
  DEV_FALLBACK_SECRET,
  resetConfigForTesting,
  setConfigForTesting,
} from './index.ts'

const workspace = (yaml?: string) => {
  const cwd = mkdtempSync(join(tmpdir(), 'encore-config-'))
  if (yaml !== undefined) {
    mkdirSync(join(cwd, 'config'))
    writeFileSync(join(cwd, DEFAULT_CONFIG_FILE), yaml)
  }
  return cwd
}

const load = (env: Record<string, string> = {}, yaml?: string) =>
  loadConfig({ env, cwd: workspace(yaml) })

const issuesOf = (fn: () => unknown): readonly string[] => {
  try {
    fn()
  } catch (err) {
    assert.ok(err instanceof ConfigError, `expected ConfigError, got ${String(err)}`)
    return err.issues
  }
  assert.fail('expected a ConfigError')
}

test('no file and no environment gives exactly the built-in defaults', () => {
  const { config: settings, sources } = load()
  assert.deepEqual(settings, defaultConfig())
  assert.deepEqual(sources, { file: null, env: [] })
  assert.equal(settings.tiers.free.chatRatePerMinute, CHAT_RATE_LIMIT_PER_MINUTE)
  assert.equal(settings.tiers.free.maxCustomDjs, MAX_CUSTOM_DJS_PER_ACCOUNT)
})

test('a file overrides nested keys and leaves the rest at their defaults', () => {
  const { config: settings, sources } = load(
    {},
    'chat:\n  presenceGraceMs: 250\ntiers:\n  free:\n    chatRatePerMinute: 2\n',
  )
  assert.equal(settings.chat.presenceGraceMs, 250)
  assert.equal(settings.chat.retentionMs, defaultConfig().chat.retentionMs)
  assert.equal(settings.tiers.free.chatRatePerMinute, 2)
  assert.equal(settings.tiers.free.maxCustomDjs, MAX_CUSTOM_DJS_PER_ACCOUNT)
  assert.match(sources.file ?? '', /config\/encore\.yaml$/)
})

test('an empty file is the same as no file', () => {
  assert.deepEqual(load({}, '').config, defaultConfig())
})

test('a new tier starts from the built-in tier and can become the default', () => {
  const { config: settings } = load(
    {},
    'defaultTier: pro\ntiers:\n  pro:\n    maxActiveRooms: 5\n    features:\n      playlistEvidence: false\n',
  )
  assert.equal(settings.defaultTier, 'pro')
  assert.equal(settings.tiers.pro.maxActiveRooms, 5)
  assert.equal(settings.tiers.pro.chatRatePerMinute, CHAT_RATE_LIMIT_PER_MINUTE)
  assert.equal(settings.tiers.pro.features.playlistEvidence, false)
  assert.ok(settings.tiers.free, 'the built-in tier stays defined')
})

test('the environment beats the file, using names derived from the key path', () => {
  assert.equal(envNameFor(['chat', 'presenceGraceMs']), 'ENCORE_CHAT_PRESENCE_GRACE_MS')
  assert.equal(
    envNameFor(['tiers', 'free', 'chatRatePerMinute']),
    'ENCORE_TIERS_FREE_CHAT_RATE_PER_MINUTE',
  )
  const { config: settings, sources } = load(
    { ENCORE_CHAT_PRESENCE_GRACE_MS: '900', ENCORE_TIERS_FREE_CHAT_RATE_PER_MINUTE: '5' },
    'chat:\n  presenceGraceMs: 250\ntiers:\n  free:\n    chatRatePerMinute: 2\n',
  )
  assert.equal(settings.chat.presenceGraceMs, 900)
  assert.equal(settings.tiers.free.chatRatePerMinute, 5)
  assert.deepEqual(sources.env, [
    'ENCORE_CHAT_PRESENCE_GRACE_MS',
    'ENCORE_TIERS_FREE_CHAT_RATE_PER_MINUTE',
  ])
})

test('established variable names keep working', () => {
  const { config: settings } = load({
    HOST: '0.0.0.0',
    PORT: '8080',
    NODE_ENV: 'test',
    LOG_FORMAT: 'pretty',
    LOG_LEVEL: 'trace',
    POSTGRES_HOST: 'postgres',
    POSTGRES_PORT: '5432',
    POSTGRES_USER: 'u',
    POSTGRES_PASSWORD: 'p',
    POSTGRES_DB: 'scratch',
    DATABASE_URL: 'postgres://example/db',
    ENCORE_TOKEN_KEY: 'k'.repeat(32),
    OPENROUTER_API_KEY: 'or-key',
    OPENROUTER_MODEL: 'some/model',
    SPOTIFY_CLIENT_ID: 'sid',
    SPOTIFY_CLIENT_SECRET: 'ssecret',
    SPOTIFY_REDIRECT_URI: 'http://127.0.0.1:3000/api/auth/spotify/callback',
    METABRAINZ_CLIENT_ID: 'mid',
    METABRAINZ_CLIENT_SECRET: 'msecret',
    METABRAINZ_REDIRECT_URI: 'http://127.0.0.1:3000/mb',
    ENCORE_OPERATOR_PROMPT: 'Be brief.',
    ENCORE_PLAYLIST_EVIDENCE_ENABLED: 'true',
  })
  assert.deepEqual(settings.server, {
    env: 'test',
    host: '0.0.0.0',
    port: 8080,
    logFormat: 'pretty',
    logLevel: 'trace',
  })
  assert.deepEqual(settings.database, {
    url: 'postgres://example/db',
    host: 'postgres',
    port: 5432,
    user: 'u',
    password: 'p',
    name: 'scratch',
  })
  assert.equal(settings.secrets.tokenKey, 'k'.repeat(32))
  assert.equal(settings.secrets.openRouterApiKey, 'or-key')
  assert.equal(settings.secrets.spotifyClientSecret, 'ssecret')
  assert.equal(settings.secrets.metabrainzClientSecret, 'msecret')
  assert.equal(settings.dj.model, 'some/model')
  assert.equal(settings.dj.operatorPrompt, 'Be brief.')
  assert.equal(settings.dj.playlistEvidenceEnabled, true)
  assert.equal(settings.spotify.redirectUri, 'http://127.0.0.1:3000/api/auth/spotify/callback')
  assert.equal(settings.metabrainz.redirectUri, 'http://127.0.0.1:3000/mb')
})

test('blank variables count as unset and booleans accept 1 and 0', () => {
  const { config: settings, sources } = load({
    DATABASE_URL: '   ',
    PORT: '',
    ENCORE_PLAYLIST_EVIDENCE_ENABLED: '1',
  })
  assert.equal(settings.database.url, '')
  assert.equal(settings.server.port, 3000)
  assert.equal(settings.dj.playlistEvidenceEnabled, true)
  assert.deepEqual(sources.env, ['ENCORE_PLAYLIST_EVIDENCE_ENABLED'])
  assert.equal(
    load({ ENCORE_PLAYLIST_EVIDENCE_ENABLED: '0' }).config.dj.playlistEvidenceEnabled,
    false,
  )
})

test('bad values are rejected with the path and source named, never the value', () => {
  const issues = issuesOf(() =>
    load({ ENCORE_CHAT_PRESENCE_GRACE_MS: 'soon-ish', ENCORE_PLAYLIST_EVIDENCE_ENABLED: 'maybe' }),
  )
  assert.equal(issues.length, 2)
  assert.match(issues.join('\n'), /chat\.presenceGraceMs: .*\(from ENCORE_CHAT_PRESENCE_GRACE_MS\)/)
  assert.match(issues.join('\n'), /dj\.playlistEvidenceEnabled: /)
  assert.doesNotMatch(issues.join('\n'), /soon-ish|maybe/)
})

test('unknown keys in the file are rejected', () => {
  const issues = issuesOf(() => load({}, 'chat:\n  presenseGraceMs: 10\nchatt: {}\n'))
  assert.match(issues.join('\n'), /presenseGraceMs/)
  assert.match(issues.join('\n'), /chatt/)
})

test('secrets and database settings in the file are rejected', () => {
  const issues = issuesOf(() =>
    load({}, 'secrets:\n  tokenKey: oops\ndatabase:\n  password: oops\n'),
  )
  assert.equal(issues.length, 2)
  assert.match(issues[0], /^secrets: set in the environment/)
  assert.match(issues[1], /^database: set in the environment/)
  assert.doesNotMatch(issues.join('\n'), /oops/)
})

test('invalid YAML names the line without echoing the content', () => {
  const issues = issuesOf(() => load({}, 'chat:\n  presenceGraceMs: [unclosed\n'))
  assert.match(issues[0], /invalid YAML at line \d+/)
  assert.doesNotMatch(issues[0], /unclosed/)
})

test('a file must be a mapping', () => {
  assert.match(issuesOf(() => load({}, '- a\n- b\n'))[0], /top level must be a mapping/)
})

test('an explicit ENCORE_CONFIG that is missing is an error; a missing default file is not', () => {
  const cwd = workspace()
  assert.match(
    issuesOf(() => loadConfig({ env: { ENCORE_CONFIG: 'nope.yaml' }, cwd }))[0],
    /cannot be read \(ENOENT\)/,
  )
  assert.equal(loadConfig({ env: {}, cwd }).sources.file, null)
})

test('ENCORE_CONFIG selects a file relative to the working directory', () => {
  const cwd = workspace()
  writeFileSync(join(cwd, 'other.yaml'), 'chat:\n  presenceGraceMs: 42\n')
  const { config: settings, sources } = loadConfig({ env: { ENCORE_CONFIG: 'other.yaml' }, cwd })
  assert.equal(settings.chat.presenceGraceMs, 42)
  assert.equal(sources.file, join(cwd, 'other.yaml'))
})

test('the default file is ignored under the test runner unless named explicitly', () => {
  const cwd = workspace('chat:\n  presenceGraceMs: 42\n')
  assert.equal(loadConfig({ env: { NODE_TEST_CONTEXT: 'child-v8' }, cwd }).sources.file, null)
  assert.equal(
    loadConfig({
      env: { NODE_TEST_CONTEXT: 'child-v8', ENCORE_CONFIG: DEFAULT_CONFIG_FILE },
      cwd,
    }).config.chat.presenceGraceMs,
    42,
  )
})

test('tiers are checked against their ceilings and the default tier must exist', () => {
  const issues = issuesOf(() =>
    load(
      {},
      `defaultTier: gold\ntiers:\n  free:\n    maxCustomDjs: ${MAX_CUSTOM_DJS_PER_ACCOUNT + 1}\n    maxActiveRooms: 1000\n`,
    ),
  )
  const joined = issues.join('\n')
  assert.match(joined, /defaultTier: must name a tier/)
  assert.match(joined, /tiers\.free\.maxCustomDjs: must not exceed the database ceiling of 20/)
  assert.match(joined, /tiers\.free\.maxActiveRooms: must not exceed rooms\.maxTotalActive/)
})

test('the operator prompt accepts up to 4000 characters', () => {
  const prompt = 'x'.repeat(4000)
  assert.equal(load({ ENCORE_OPERATOR_PROMPT: prompt }).config.dj.operatorPrompt, prompt)
})

test('the operator prompt is bounded and provider bases must be URLs', () => {
  const joined = issuesOf(() =>
    load({
      ENCORE_OPERATOR_PROMPT: 'x'.repeat(MAX_OPERATOR_PROMPT_LENGTH + 1),
      ENCORE_PROVIDERS_SPOTIFY_API_BASE: 'nope',
    }),
  ).join('\n')
  assert.match(joined, /dj\.operatorPrompt/)
  assert.match(joined, /providers\.spotifyApiBase/)
})

test('ENCORE_TOKEN_KEY production rules hold at load time', () => {
  assert.match(
    issuesOf(() => load({ NODE_ENV: 'production' })).join('\n'),
    /secrets\.tokenKey: ENCORE_TOKEN_KEY is required in production/,
  )
  assert.match(
    issuesOf(() => load({ NODE_ENV: 'production', ENCORE_TOKEN_KEY: DEV_FALLBACK_SECRET })).join(
      '\n',
    ),
    /placeholder dev secret/,
  )
  assert.equal(
    load({ NODE_ENV: 'production', ENCORE_TOKEN_KEY: 'a-real-production-secret-value' }).config
      .server.env,
    'production',
  )
  assert.equal(load({ NODE_ENV: 'development' }).config.secrets.tokenKey, '')
})

test('config() returns the same deeply frozen instance until reset', () => {
  resetConfigForTesting()
  const first = config()
  assert.equal(config(), first)
  assert.ok(Object.isFrozen(first))
  assert.ok(Object.isFrozen(first.tiers.free.features))
  assert.throws(() => {
    ;(first.chat as { presenceGraceMs: number }).presenceGraceMs = 1
  }, TypeError)
  resetConfigForTesting()
  assert.notEqual(config(), first)
})

test('setConfigForTesting validates overrides and replaces the singleton', () => {
  setConfigForTesting({ chat: { presenceGraceMs: 7 }, tiers: { free: { chatRatePerMinute: 3 } } })
  assert.equal(config().chat.presenceGraceMs, 7)
  assert.equal(config().tiers.free.chatRatePerMinute, 3)
  assert.equal(config().chat.retentionMs, defaultConfig().chat.retentionMs)
  assert.throws(() => setConfigForTesting({ tiers: { free: { maxCustomDjs: 99 } } }), ConfigError)
  resetConfigForTesting()
})

test('configSources() reports names, never values', () => {
  resetConfigForTesting()
  const sources = configSources()
  const serialised = JSON.stringify(sources)
  for (const secret of [process.env.ENCORE_TOKEN_KEY, process.env.POSTGRES_PASSWORD]) {
    if (secret) assert.equal(serialised.includes(secret), false)
  }
  assert.ok(Array.isArray(sources.env))
})

test('the testing helpers refuse to run in production', () => {
  const previous = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    assert.throws(() => setConfigForTesting({}), /not available in production/)
    assert.throws(() => resetConfigForTesting(), /not available in production/)
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previous
  }
})

test('the committed example file, uncommented, matches the built-in defaults', () => {
  const example = readFileSync(
    new URL('../../../config/encore.example.yaml', import.meta.url),
    'utf8',
  )
  // Uncomment only `key:` lines; prose comments stay comments.
  const uncommented = example
    .split('\n')
    .map((line) => {
      const match = /^# ?(\s*[A-Za-z][A-Za-z0-9]*:(?: .*)?)$/.exec(line)
      return match ? match[1] : line
    })
    .join('\n')
  const sections = Object.keys(parse(uncommented) as object).sort()
  assert.deepEqual(
    sections,
    Object.keys(defaultConfig())
      .filter((key) => !['server', 'database', 'secrets'].includes(key))
      .sort(),
    'every file-configurable section is present in the example',
  )
  const cwd = workspace(uncommented)
  assert.deepEqual(loadConfig({ env: {}, cwd }).config, defaultConfig())
  // Commented out, it changes nothing.
  assert.deepEqual(load({}, example).config, defaultConfig())
})

test('the DJ queue depth defaults to 5, honours file and environment, and has a ceiling', () => {
  assert.equal(load().config.dj.queueDepth, 5)
  assert.equal(load({}, 'dj:\n  queueDepth: 8\n').config.dj.queueDepth, 8)
  assert.equal(
    load({ ENCORE_DJ_QUEUE_DEPTH: '3' }, 'dj:\n  queueDepth: 8\n').config.dj.queueDepth,
    3,
  )
  for (const bad of ['0', '21', 'many']) {
    assert.ok(
      issuesOf(() => load({ ENCORE_DJ_QUEUE_DEPTH: bad })).some((issue) =>
        issue.includes('dj.queueDepth'),
      ),
      bad,
    )
  }
})

test('the genre search page cannot exceed what Spotify accepts', () => {
  assert.equal(load().config.providers.genrePageSize, SPOTIFY_SEARCH_MAX_LIMIT)
  const issues = issuesOf(() => load({}, 'providers:\n  genrePageSize: 20\n'))
  assert.ok(
    issues.some((issue) => issue.includes('providers.genrePageSize')),
    issues.join('; '),
  )
})

test('cached Spotify answers and DJ batches are kept long, to save Spotify calls', () => {
  const day = 24 * 60 * 60 * 1000
  const { cache, dj, providers } = load().config
  assert.equal(cache.trackTtlMs, 90 * day, 'a Spotify track id never changes')
  assert.equal(cache.notFoundTtlMs, day, 'Spotify may add a missing song')
  assert.equal(cache.genreTtlMs, day)
  assert.equal(dj.batchTtlMs, 14 * day)
  assert.equal(dj.seedBackfillGapMs, 60 * 1000)
  // A named-song search sees every version Spotify allows in one call.
  assert.equal(providers.trackSearchLimit, SPOTIFY_SEARCH_MAX_LIMIT)
  const issues = issuesOf(() => load({}, 'providers:\n  trackSearchLimit: 20\n'))
  assert.ok(
    issues.some((issue) => issue.includes('providers.trackSearchLimit')),
    issues.join('; '),
  )
  assert.equal(load({ ENCORE_DJ_BATCH_TTL_MS: '5000' }).config.dj.batchTtlMs, 5000)
})

test('the environment example documents every server alias and leaves Spotify credentials blank', () => {
  const example = readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8')
  const assignments = [...example.matchAll(/^(?:# *)?([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1])
  assert.deepEqual(assignments.sort(), [...Object.values(ENV_ALIASES), 'ENCORE_CONFIG'].sort())
  assert.match(example, /^SPOTIFY_CLIENT_SECRET=$/m)
  assert.match(example, /^SPOTIFY_CLIENT_ID=$/m)
})
