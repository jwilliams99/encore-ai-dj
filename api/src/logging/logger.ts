import { getLogContext } from './context.ts'
import { redact } from './redaction.ts'
import { LOG_LEVELS } from './types.ts'
import type {
  CreateLoggerOptions,
  LogBindings,
  LogFields,
  LogFormat,
  LogLevel,
  LogRecord,
  LogSink,
  Logger,
  MemorySink,
} from './types.ts'

function consoleSink(): LogSink {
  return {
    write(line: string, level: LogLevel) {
      if (level === 'error' || level === 'warn') {
        console.error(line)
      } else {
        console.log(line)
      }
    },
  }
}

export function createMemorySink(): MemorySink {
  const lines: string[] = []
  return {
    get lines() {
      return lines
    },
    write(line: string) {
      lines.push(line)
    },
    clear() {
      lines.length = 0
    },
  }
}

function serializeError(err: unknown): { name: string; message: string } | unknown {
  if (err instanceof Error) {
    return { name: err.name, message: err.message }
  }
  return err
}

function prepareFields(fields: LogFields | undefined): LogFields {
  if (!fields) return {}
  const prepared: LogFields = {}
  for (const [key, value] of Object.entries(fields)) {
    prepared[key] = key === 'err' || key === 'error' ? serializeError(value) : value
  }
  return redact(prepared) as LogFields
}

function formatPretty(record: LogRecord): string {
  const {
    ts: _ts,
    level,
    msg,
    service: _service,
    env: _env,
    component,
    request_id,
    ...rest
  } = record
  const extras = Object.keys(rest).length > 0 ? ` ${JSON.stringify(rest)}` : ''
  const scope = [component, request_id].filter(Boolean).join(' ')
  const prefix = scope ? ` ${scope}` : ''
  return `${level.toUpperCase()}${prefix} ${msg}${extras}`
}

function formatRecord(record: LogRecord, format: LogFormat): string {
  if (format === 'pretty') return formatPretty(record)
  return JSON.stringify(record)
}

export function createLogger(options: CreateLoggerOptions): Logger {
  const format = options.format ?? 'json'
  const minLevel = options.level ?? 'debug'
  const lowest = LOG_LEVELS.indexOf(minLevel)
  const sink = options.sink ?? consoleSink()
  const baseBindings: LogBindings = {
    ...(options.bindings ?? {}),
    ...(options.component ? { component: options.component } : {}),
  }

  const emit = (level: LogLevel, msg: string, fields?: LogFields) => {
    if (LOG_LEVELS.indexOf(level) < lowest) return
    const context = getLogContext() ?? {}
    const safeFields = prepareFields(fields)
    const record: LogRecord = {
      ts: new Date().toISOString(),
      level,
      msg: String(redact(msg)),
      service: options.service,
      env: options.env,
      ...baseBindings,
      ...context,
      ...safeFields,
    }

    // Ensure core envelope keys win over accidental field collisions.
    record.ts = new Date().toISOString()
    record.level = level
    record.msg = String(redact(msg))
    record.service = options.service
    record.env = options.env

    sink.write(formatRecord(record, format), level)
  }

  const logger: Logger = {
    trace(msg, fields) {
      emit('trace', msg, fields)
    },
    debug(msg, fields) {
      emit('debug', msg, fields)
    },
    info(msg, fields) {
      emit('info', msg, fields)
    },
    warn(msg, fields) {
      emit('warn', msg, fields)
    },
    error(msg, fields) {
      emit('error', msg, fields)
    },
    child(bindings: LogBindings) {
      const { component, ...rest } = bindings
      return createLogger({
        service: options.service,
        env: options.env,
        component: component ?? (baseBindings.component as string | undefined),
        format,
        level: minLevel,
        sink,
        bindings: { ...baseBindings, ...rest, ...(component ? { component } : {}) },
      })
    },
  }

  return logger
}
