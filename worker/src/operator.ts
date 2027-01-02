import knex from 'knex'
import { config } from './config.ts'
import { grantRunner, migrations, stop, submit, current } from './store.ts'

async function operator(action: string) {
  const { connection } = config(undefined, true)
  const db = knex({ client: 'pg', connection })
  try {
    // Refuse a privileged login, including a volume initialised by an older image.
    const allowed = await db('pg_roles')
      .whereRaw('rolname = current_user')
      .where({
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolinherit: false,
        rolreplication: false,
        rolbypassrls: false,
      })
      .first('rolname')
    if (!allowed) throw Error('Unsafe operator privileges')
    switch (action) {
      case 'init':
        await db.migrate.latest(migrations)
        await grantRunner(db, 'mi_runner', 'public')
        break
      case 'pause':
      case 'resume':
        await stop(db, action === 'pause')
        break
      case 'demo': {
        const now = Date.now()
        const revision =
          Number((await db('worker_scopes').where({ room: 'sample' }).first())?.revision ?? 0) + 1
        const submitted = await submit(db, {
          room: 'sample',
          owner: 'fixture',
          revision,
          expires: now + 3600000,
          input: {
            from: 0,
            until: 3,
            candidates: ['A'],
            facts: [
              { id: 1, candidate: 'A', signal: 'return', at: 1 },
              { id: 2, candidate: 'A', signal: 'return', at: 2 },
              { id: 3, candidate: 'A', signal: 'skip', at: 3 },
            ],
          },
        })
        if (!submitted) throw Error('paused or duplicate')
        break
      }
      case 'status': {
        const result = await current(db, 'fixture', 'sample')
        console.log(
          JSON.stringify({
            enabled: (await db('worker_control').first()).enabled,
            path: result?.path ?? 'none',
            claims: result?.claims.length ?? 0,
            calls: Number((await db('worker_calls').count().first())?.count),
          }),
        )
        break
      }
      case 'rollback':
        await db.migrate.down(migrations)
        break
      default:
        throw Error('unknown operator command')
    }
  } finally {
    await db.destroy()
  }
}
operator(process.argv[2]).catch(() => {
  console.error('Operation refused. Check settings, stop state and retained evidence.')
  process.exitCode = 1
})
