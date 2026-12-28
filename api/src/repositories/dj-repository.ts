import { randomBytes } from 'node:crypto'
import type { Knex } from 'knex'
import {
  MAX_CUSTOM_DJS_PER_ACCOUNT,
  presetDjs,
  type CustomDj,
  type CreateDjInput,
  type UpdateDjInput,
  type CoverIntervalMinutes,
} from '@encore/contracts'

export type DjRecord = CustomDj

/** The default DJs (Rusty, Gigi, Vex), seeded as editable custom DJs on first login. */
export const INITIAL_CUSTOM_DJS: CreateDjInput[] = presetDjs.map((preset) => ({
  name: preset.dj,
  style: preset.style,
  prompt: preset.prompt,
}))
/** The DJ a room opens with. */
export const INITIAL_CUSTOM_DJ: CreateDjInput = INITIAL_CUSTOM_DJS[0]

/**
 * Seed the default DJs when the account has none, up to its allowance.
 * Safe under concurrent calls: duplicate-name races resolve to a no-op.
 */
export async function ensureInitialCustomDj(
  djRepo: DjRepository,
  accountId: string,
  // The account's DJ allowance (entitlementsFor): never seed past it.
  maxDjs: number = MAX_CUSTOM_DJS_PER_ACCOUNT,
): Promise<string[]> {
  // The names of the DJs created here, in order (none for an existing account).
  const created: string[] = []
  if ((await djRepo.countByAccount(accountId)) > 0) return created
  for (const dj of INITIAL_CUSTOM_DJS.slice(0, maxDjs)) {
    try {
      await djRepo.create(accountId, dj, { maxDjs })
      created.push(dj.name)
    } catch (err: unknown) {
      const status = (err as Error & { statusCode?: number }).statusCode
      // Another request won the race, or the account already filled its slots.
      if (status === 409 || status === 400) continue
      throw err
    }
  }
  return created
}

export type CreateDjOptions = {
  // The account's allowance from entitlementsFor(); never above the database
  // ceiling MAX_CUSTOM_DJS_PER_ACCOUNT, which the trigger enforces regardless.
  maxDjs?: number
}

export interface DjRepository {
  listByAccount(accountId: string): Promise<DjRecord[]>
  findById(id: string, accountId: string): Promise<DjRecord | null>
  create(accountId: string, input: CreateDjInput, options?: CreateDjOptions): Promise<DjRecord>
  update(id: string, accountId: string, input: UpdateDjInput): Promise<DjRecord | null>
  delete(id: string, accountId: string): Promise<boolean>
  countByAccount(accountId: string): Promise<number>
}

function createDjLimitError(limit: number): Error & { statusCode: number } {
  const err = new Error(`Maximum of ${limit} custom DJs per account exceeded`) as Error & {
    statusCode: number
  }
  err.statusCode = 400
  return err
}

function createDuplicateDjNameError(): Error & { statusCode: number } {
  const err = new Error('A custom DJ with this name already exists')
  ;(err as Error & { statusCode: number }).statusCode = 409
  return err as Error & { statusCode: number }
}

function mapDjRow(row: Record<string, unknown>): DjRecord {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    name: String(row.name),
    prompt: row.prompt ? String(row.prompt) : null,
    style: String(row.style),
    coverIntervalMinutes:
      row.cover_interval_minutes === null || row.cover_interval_minutes === undefined
        ? null
        : (Number(row.cover_interval_minutes) as CoverIntervalMinutes),
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  }
}

export class KnexDjRepository implements DjRepository {
  private readonly db: Knex

  constructor(db: Knex) {
    this.db = db
  }

  async listByAccount(accountId: string): Promise<DjRecord[]> {
    const rows = await this.db('custom_djs')
      .where({ account_id: accountId })
      .whereNull('deleted_at')
      .orderBy('created_at', 'asc')
    return rows.map(mapDjRow)
  }

  async findById(id: string, accountId: string): Promise<DjRecord | null> {
    const row = await this.db('custom_djs')
      .where({ id, account_id: accountId })
      .whereNull('deleted_at')
      .first()
    return row ? mapDjRow(row) : null
  }

  async create(
    accountId: string,
    input: CreateDjInput,
    options: CreateDjOptions = {},
  ): Promise<DjRecord> {
    const maxDjs = Math.min(
      options.maxDjs ?? MAX_CUSTOM_DJS_PER_ACCOUNT,
      MAX_CUSTOM_DJS_PER_ACCOUNT,
    )
    const id = randomBytes(16).toString('base64url')
    try {
      return await this.db.transaction(async (trx) => {
        // Same lock the trigger takes, so concurrent creates for the last slot
        // serialise and the allowance holds at any value.
        await trx('accounts').where({ id: accountId }).forUpdate().first('id')
        const [{ count }] = await trx('custom_djs')
          .where({ account_id: accountId })
          .whereNull('deleted_at')
          .count()
        if (Number(count) >= maxDjs) throw createDjLimitError(maxDjs)
        const [row] = await trx('custom_djs')
          .insert({
            id,
            account_id: accountId,
            name: input.name.trim(),
            prompt: input.prompt?.trim() || null,
            style: input.style?.trim() || 'General',
          })
          .returning('*')
        return mapDjRow(row)
      })
    } catch (err: unknown) {
      if (
        (err as Error & { code?: string })?.code === '23505' ||
        (err as Error)?.message?.includes('unique constraint')
      ) {
        throw createDuplicateDjNameError()
      }
      throw err
    }
  }

  async update(id: string, accountId: string, input: UpdateDjInput): Promise<DjRecord | null> {
    const updates: Record<string, unknown> = {
      updated_at: this.db.fn.now(),
    }
    if (input.name !== undefined) updates.name = input.name.trim()
    if (input.prompt !== undefined) updates.prompt = input.prompt.trim() || null
    if (input.style !== undefined) updates.style = input.style.trim() || 'General'
    if (input.coverIntervalMinutes !== undefined)
      updates.cover_interval_minutes = input.coverIntervalMinutes

    try {
      const [row] = await this.db('custom_djs')
        .where({ id, account_id: accountId })
        .whereNull('deleted_at')
        .update(updates)
        .returning('*')
      return row ? mapDjRow(row) : null
    } catch (err: unknown) {
      if (
        (err as Error & { code?: string })?.code === '23505' ||
        (err as Error)?.message?.includes('unique constraint')
      ) {
        throw createDuplicateDjNameError()
      }
      throw err
    }
  }

  async delete(id: string, accountId: string): Promise<boolean> {
    // Soft delete: a deleted DJ is kept for analysis; its name can be reused.
    const count = await this.db('custom_djs')
      .where({ id, account_id: accountId })
      .whereNull('deleted_at')
      .update({ deleted_at: this.db.fn.now() })
    return count > 0
  }

  async countByAccount(accountId: string): Promise<number> {
    const [{ count }] = await this.db('custom_djs')
      .where({ account_id: accountId })
      .whereNull('deleted_at')
      .count()
    return Number(count)
  }
}

export class InMemoryDjRepository implements DjRepository {
  private readonly djs = new Map<string, DjRecord>()

  async listByAccount(accountId: string): Promise<DjRecord[]> {
    const res: DjRecord[] = []
    for (const dj of this.djs.values()) {
      if (dj.accountId === accountId) res.push({ ...dj })
    }
    return res.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  async findById(id: string, accountId: string): Promise<DjRecord | null> {
    const dj = this.djs.get(id)
    if (!dj || dj.accountId !== accountId) return null
    return { ...dj }
  }

  async create(
    accountId: string,
    input: CreateDjInput,
    options: CreateDjOptions = {},
  ): Promise<DjRecord> {
    const maxDjs = Math.min(
      options.maxDjs ?? MAX_CUSTOM_DJS_PER_ACCOUNT,
      MAX_CUSTOM_DJS_PER_ACCOUNT,
    )
    if ((await this.countByAccount(accountId)) >= maxDjs) throw createDjLimitError(maxDjs)
    const trimmedName = input.name.trim().toLowerCase()
    for (const dj of this.djs.values()) {
      if (dj.accountId === accountId && dj.name.toLowerCase() === trimmedName) {
        throw createDuplicateDjNameError()
      }
    }
    const id = randomBytes(16).toString('base64url')
    const nowIso = new Date().toISOString()
    const record: DjRecord = {
      id,
      accountId,
      name: input.name.trim(),
      prompt: input.prompt?.trim() || null,
      style: input.style?.trim() || 'General',
      coverIntervalMinutes: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    }
    this.djs.set(id, record)
    return { ...record }
  }

  async update(id: string, accountId: string, input: UpdateDjInput): Promise<DjRecord | null> {
    const dj = this.djs.get(id)
    if (!dj || dj.accountId !== accountId) return null
    if (input.name !== undefined) {
      const trimmedName = input.name.trim().toLowerCase()
      for (const existing of this.djs.values()) {
        if (
          existing.id !== id &&
          existing.accountId === accountId &&
          existing.name.toLowerCase() === trimmedName
        ) {
          throw createDuplicateDjNameError()
        }
      }
      dj.name = input.name.trim()
    }
    if (input.prompt !== undefined) dj.prompt = input.prompt.trim() || null
    if (input.style !== undefined) dj.style = input.style.trim() || 'General'
    if (input.coverIntervalMinutes !== undefined)
      dj.coverIntervalMinutes = input.coverIntervalMinutes
    dj.updatedAt = new Date().toISOString()
    return { ...dj }
  }

  async delete(id: string, accountId: string): Promise<boolean> {
    const dj = this.djs.get(id)
    if (!dj || dj.accountId !== accountId) return false
    return this.djs.delete(id)
  }

  async countByAccount(accountId: string): Promise<number> {
    let count = 0
    for (const dj of this.djs.values()) {
      if (dj.accountId === accountId) count++
    }
    return count
  }
}
