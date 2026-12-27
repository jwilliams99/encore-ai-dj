import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { parse, YAMLParseError } from 'yaml'
import { defaultConfig, DEFAULT_TIER } from './defaults.ts'
import { configSchema, ENV_ONLY_SECTIONS, type EncoreConfig } from './schema.ts'

// Precedence, lowest to highest: built-in defaults → YAML file → environment
// (→ test overrides). Secrets and database settings come from the environment
// only. Errors name key paths and the variable or file they came from, never
// the offending value.

export const DEFAULT_CONFIG_FILE = 'config/encore.yaml'

export type ConfigSources = {
  file: string | null
  env: string[]
}

export type LoadedConfig = {
  config: EncoreConfig
  sources: ConfigSources
}

export type LoadConfigOptions = {
  env: Record<string, string | undefined>
  cwd: string
  // Applied after the environment. Used by setConfigForTesting only.
  overrides?: unknown
}

export class ConfigError extends Error {
  readonly issues: readonly string[]
  constructor(issues: readonly string[]) {
    super(`Invalid Encore configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`)
    this.name = 'ConfigError'
    this.issues = issues
  }
}

// Established variable names, kept so existing .env files and deployments
// keep working. Keys in env-only sections are read from these names only.
export const ENV_ALIASES: Readonly<Record<string, string>> = {
  'server.env': 'NODE_ENV',
  'server.host': 'HOST',
  'server.port': 'PORT',
  'server.logFormat': 'LOG_FORMAT',
  'server.logLevel': 'LOG_LEVEL',
  'database.url': 'DATABASE_URL',
  'database.host': 'POSTGRES_HOST',
  'database.port': 'POSTGRES_PORT',
  'database.user': 'POSTGRES_USER',
  'database.password': 'POSTGRES_PASSWORD',
  'database.name': 'POSTGRES_DB',
  'secrets.tokenKey': 'ENCORE_TOKEN_KEY',
  'secrets.openRouterApiKey': 'OPENROUTER_API_KEY',
  'secrets.spotifyClientId': 'SPOTIFY_CLIENT_ID',
  'secrets.spotifyClientSecret': 'SPOTIFY_CLIENT_SECRET',
  'secrets.metabrainzClientId': 'METABRAINZ_CLIENT_ID',
  'secrets.metabrainzClientSecret': 'METABRAINZ_CLIENT_SECRET',
  'dj.model': 'OPENROUTER_MODEL',
  'dj.operatorPrompt': 'ENCORE_OPERATOR_PROMPT',
  'dj.playlistEvidenceEnabled': 'ENCORE_PLAYLIST_EVIDENCE_ENABLED',
  'spotify.redirectUri': 'SPOTIFY_REDIRECT_URI',
  'cache.redisUrl': 'REDIS_URL',
  'metabrainz.redirectUri': 'METABRAINZ_REDIRECT_URI',
}

// Sections whose keys are read only from their alias, with no derived name.
const ALIAS_ONLY_SECTIONS = new Set<string>(['server', ...ENV_ONLY_SECTIONS])

const toUpperSnake = (segment: string) =>
  segment
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .toUpperCase()

/** `chat.presenceGraceMs` → `ENCORE_CHAT_PRESENCE_GRACE_MS`. */
export const envNameFor = (path: readonly string[]) => `ENCORE_${path.map(toUpperSnake).join('_')}`

type Plain = Record<string, unknown>
const isPlain = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function deepMerge(base: unknown, override: unknown): unknown {
  if (!isPlain(base) || !isPlain(override)) return override === undefined ? base : override
  const merged: Plain = { ...base }
  for (const [key, value] of Object.entries(override)) {
    merged[key] = deepMerge(base[key], value)
  }
  return merged
}

// Tiers named only in a file or override start from the built-in tier, so a
// file can declare `pro: { maxCustomDjs: 20 }` without restating every limit.
function mergeLayer(base: Plain, layer: unknown): Plain {
  if (!isPlain(layer)) return base
  const merged = deepMerge(base, { ...layer, tiers: undefined }) as Plain
  if (isPlain(layer.tiers)) {
    const baseTiers = isPlain(base.tiers) ? base.tiers : {}
    const fallback = baseTiers[DEFAULT_TIER]
    const tiers: Plain = { ...baseTiers }
    for (const [name, tier] of Object.entries(layer.tiers)) {
      tiers[name] = deepMerge(baseTiers[name] ?? fallback, tier)
    }
    merged.tiers = tiers
  } else if (layer.tiers !== undefined) {
    merged.tiers = layer.tiers
  }
  return merged
}

const blankToUndefined = (value: string | undefined) => {
  const trimmed = value?.trim()
  return trimmed ? value : undefined
}

// Convert an environment string to the type of the value it replaces. An
// unconvertible value is passed through unchanged so validation reports it.
function coerce(raw: string, current: unknown): unknown {
  if (typeof current === 'number') return Number(raw.trim())
  if (typeof current === 'boolean') {
    const normalised = raw.trim().toLowerCase()
    if (normalised === 'true' || normalised === '1') return true
    if (normalised === 'false' || normalised === '0') return false
    return raw
  }
  return raw
}

function applyEnv(
  target: Plain,
  env: LoadConfigOptions['env'],
  used: string[],
  origin: Map<string, string>,
  path: string[] = [],
) {
  for (const [key, value] of Object.entries(target)) {
    const here = [...path, key]
    if (isPlain(value)) {
      applyEnv(value, env, used, origin, here)
      continue
    }
    const dotted = here.join('.')
    const alias = ENV_ALIASES[dotted]
    const derived = ALIAS_ONLY_SECTIONS.has(here[0]) ? undefined : envNameFor(here)
    const name = [derived, alias].find(
      (candidate) => candidate && blankToUndefined(env[candidate]) !== undefined,
    )
    if (!name) continue
    target[key] = coerce(env[name] as string, value)
    used.push(name)
    origin.set(dotted, name)
  }
}

function readFile(path: string): unknown {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? 'read error'
    throw new ConfigError([`config file ${path}: cannot be read (${code})`])
  }
  try {
    return parse(text) ?? {}
  } catch (err) {
    if (err instanceof YAMLParseError) {
      const at = err.linePos?.[0]
      const where = at ? ` at line ${at.line}, column ${at.col}` : ''
      throw new ConfigError([`config file ${path}: invalid YAML${where} (${err.code})`])
    }
    throw err
  }
}

export function loadConfig(options: LoadConfigOptions): LoadedConfig {
  const { env, cwd } = options
  const explicit = blankToUndefined(env.ENCORE_CONFIG)?.trim()
  // Under the Node test runner, ignore a developer's local file so tests see
  // the defaults; an explicit ENCORE_CONFIG still applies.
  const underTestRunner = Boolean(env.NODE_TEST_CONTEXT)
  let filePath: string | null = null
  if (explicit) {
    filePath = isAbsolute(explicit) ? explicit : resolve(cwd, explicit)
  } else if (!underTestRunner && options.overrides === undefined) {
    const candidate = resolve(cwd, DEFAULT_CONFIG_FILE)
    if (existsSync(candidate)) filePath = candidate
  }

  let merged = defaultConfig() as unknown as Plain
  if (filePath) {
    const fromFile = readFile(filePath)
    if (!isPlain(fromFile)) {
      throw new ConfigError([`config file ${filePath}: top level must be a mapping`])
    }
    const forbidden = ENV_ONLY_SECTIONS.filter((section) => section in fromFile)
    if (forbidden.length > 0) {
      throw new ConfigError(
        forbidden.map(
          (section) =>
            `${section}: set in the environment (.env), not in the config file ${filePath}`,
        ),
      )
    }
    merged = mergeLayer(merged, fromFile)
  }

  const used: string[] = []
  const origin = new Map<string, string>()
  applyEnv(merged, env, used, origin)
  if (options.overrides !== undefined) merged = mergeLayer(merged, options.overrides)

  const result = configSchema.safeParse(merged)
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => {
        const dotted = issue.path.join('.')
        const from = origin.get(dotted)
        const label = dotted || '(root)'
        return `${label}: ${issue.message}${from ? ` (from ${from})` : ''}`
      }),
    )
  }
  return { config: result.data, sources: { file: filePath, env: [...new Set(used)].sort() } }
}
