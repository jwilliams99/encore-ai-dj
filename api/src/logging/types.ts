// Most detailed first. A logger writes its level and everything above it.
export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error'] as const
export type LogLevel = (typeof LOG_LEVELS)[number]

export type LogFormat = 'json' | 'pretty'

export type LogContext = {
  request_id?: string
  account_id?: string
  room_id?: string
  [key: string]: unknown
}

export type LogBindings = {
  component?: string
  [key: string]: unknown
}

export type LogFields = {
  [key: string]: unknown
}

export type LogRecord = {
  ts: string
  level: LogLevel
  msg: string
  service: string
  env: string
  component?: string
  request_id?: string
  account_id?: string
  room_id?: string
  [key: string]: unknown
}

export type LogSink = {
  write(line: string, level: LogLevel): void
}

export type MemorySink = LogSink & {
  readonly lines: string[]
  clear(): void
}

export type Logger = {
  trace(msg: string, fields?: LogFields): void
  debug(msg: string, fields?: LogFields): void
  info(msg: string, fields?: LogFields): void
  warn(msg: string, fields?: LogFields): void
  error(msg: string, fields?: LogFields): void
  child(bindings: LogBindings): Logger
}

export type CreateLoggerOptions = {
  service: string
  env: string
  component?: string
  format?: LogFormat
  // The least severe level written (default debug, so trace is off).
  level?: LogLevel
  sink?: LogSink
  bindings?: LogBindings
}
