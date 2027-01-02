import { createHash } from 'node:crypto'
import { z } from 'zod'

const candidate = z.enum(['A', 'B', 'C'])
const factId = z.int().positive().max(1000)
const time = z.int().nonnegative()
const unique = <T>(xs: T[]) => new Set(xs).size === xs.length

// Local labels only. The adapter cannot receive a listener, track URI or free text.
export const question = z
  .strictObject({
    from: time,
    until: time,
    candidates: z.array(candidate).min(1).max(3).refine(unique),
    facts: z
      .array(
        z.strictObject({
          id: factId,
          candidate,
          signal: z.enum(['return', 'skip', 'automatic']),
          at: time,
        }),
      )
      .max(24),
  })
  .refine(
    (q) =>
      q.from <= q.until &&
      unique(q.facts.map((f) => f.id)) &&
      q.facts.every((f) => q.candidates.includes(f.candidate) && f.at >= q.from && f.at <= q.until),
  )
export type Question = z.infer<typeof question>
const model = z.string().regex(/^[a-z0-9-]{1,32}$/)
const configuration = z
  .strictObject({
    members: z.tuple([model, model, model]),
    chair: model,
    deadlineMs: z.int().min(1).max(5000),
    tokenLimit: z.int().min(1).max(8192),
  })
  .refine((c) => unique([...c.members, c.chair]))
export const settings = configuration.parse({
  members: ['fixture-one', 'fixture-two', 'fixture-three'],
  chair: 'fixture-chair',
  deadlineMs: 1000,
  tokenLimit: 8192,
})
export const version = 'simulated-v1'
export const maxCalls = settings.members.length * 2 + 1
const ids = z.array(factId).max(24).refine(unique)
const abstain = z.strictObject({ abstain: z.literal(true) })
const proposal = z.strictObject({
  candidate,
  support: ids,
  against: ids,
  uncertainty: z.enum(['high', 'medium']),
  test: z.enum(['tempo', 'style', 'artist']),
})
const alias = z.enum(['X', 'Y', 'Z'])
const critique = z.strictObject({
  scores: z
    .array(
      z.strictObject({
        alias,
        rank: z.int().min(1).max(2),
        flag: z.enum(['supported', 'uncertain', 'unsupported']),
      }),
    )
    .length(2),
})
const selection = z.strictObject({
  selected: z.array(alias).min(1).max(3).refine(unique),
  citations: ids,
})
type Claim = z.infer<typeof proposal>
type Opinion = Claim | z.infer<typeof abstain>
type Peer = { alias: z.infer<typeof alias>; claim: Opinion }
type Score = z.infer<typeof critique>['scores'][number]
type Task =
  | { round: 'opinion' }
  | { round: 'review'; peers: Peer[] }
  | { round: 'chair'; peers: Peer[]; reviews: Score[][] }
export type Request = Task & { id: string; model: string; input: Question }
export type Adapter = (request: Request) => unknown
export type Journal = (request: Request, dispatch: () => Promise<unknown>) => Promise<unknown>
type Finding = Pick<Claim, 'candidate' | 'support' | 'against'> & {
  confidence: number
  tentative: boolean
  tests: Claim['test'][]
  dissent: Score['flag'][]
}
export type Result =
  | { path: 'unknown' | 'council'; claims: Finding[] }
  | { path: 'fallback'; claims: []; reason: Request['round'] | 'budget' }
const unknown: Result = { path: 'unknown', claims: [] }

function citations(q: Question, key: Claim['candidate']) {
  const matching = q.facts.filter((f) => f.candidate === key)
  return {
    support: matching.filter((f) => f.signal === 'return').map((f) => f.id),
    against: matching.filter((f) => f.signal === 'skip').map((f) => f.id),
  }
}
function same(a: number[], b: number[]) {
  return a.length === b.length && a.every((id) => b.includes(id))
}

export function simulate(r: Request) {
  switch (r.round) {
    case 'opinion': {
      const pick = r.input.facts.find((f) => f.signal === 'return')
      if (!pick) return { abstain: true }
      const tests = ['tempo', 'style', 'artist']
      return {
        candidate: pick.candidate,
        ...citations(r.input, pick.candidate),
        uncertainty: 'high',
        test: tests[settings.members.indexOf(r.model)] ?? 'style',
      }
    }
    case 'review':
      return { scores: r.peers.map((p) => ({ alias: p.alias, rank: 1, flag: 'uncertain' })) }
    case 'chair': {
      const selected = r.peers.filter((p) => 'support' in p.claim)
      return {
        selected: selected.map((p) => p.alias),
        citations: [
          ...new Set(
            selected.flatMap((p) =>
              'support' in p.claim ? [...p.claim.support, ...p.claim.against] : [],
            ),
          ),
        ],
      }
    }
  }
}

// Stable per analysis so a replay interprets saved aliases exactly as issued.
function shuffle<T>(seed: string, values: T[]) {
  const bytes = createHash('sha256').update(seed).digest()
  const copy = [...values]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1)
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

async function bounded(ask: Adapter, request: Request, config: typeof settings) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    // One UTF-8 byte per simulated token is a conservative upper bound.
    const used = Buffer.byteLength(JSON.stringify(request))
    if (used >= config.tokenLimit) throw Error('input limit')
    const reply = await Promise.race([
      Promise.resolve().then(() => ask(structuredClone(request))),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('deadline')), config.deadlineMs)
      }),
    ])
    if (used + Buffer.byteLength(JSON.stringify(reply)) > config.tokenLimit)
      throw Error('reply limit')
    return reply
  } finally {
    clearTimeout(timer)
  }
}

function verifyChair(q: Question, peers: Peer[], reviews: Score[][], raw: unknown): Result {
  const decision = selection.or(abstain).parse(raw)
  if ('abstain' in decision) return unknown
  const selected = peers.filter((p) => decision.selected.includes(p.alias))
  const chosen = selected.map((p) => {
    if ('abstain' in p.claim) throw Error('no claim')
    return p.claim
  })
  if (
    chosen.length !== decision.selected.length ||
    !same([...new Set(chosen.flatMap((c) => [...c.support, ...c.against]))], decision.citations)
  )
    throw Error('citation mismatch')
  const claims: Finding[] = []
  for (const key of new Set(chosen.map((c) => c.candidate))) {
    const { support, against } = citations(q, key)
    if (support.length <= against.length) continue
    const names = selected
      .filter((p) => 'candidate' in p.claim && p.claim.candidate === key)
      .map((p) => p.alias)
    const dissent = reviews
      .flat()
      .filter((r) => names.includes(r.alias) && r.flag !== 'supported')
      .map((r) => r.flag)
    claims.push({
      candidate: key,
      support,
      against,
      confidence: support.length / (support.length + against.length),
      tentative: true,
      tests: [...new Set(chosen.filter((c) => c.candidate === key).map((c) => c.test))],
      dissent,
    })
  }
  return claims.length ? { path: 'council', claims } : unknown
}

export async function council(
  analysis: string,
  data: Question,
  ask: Adapter = simulate,
  overrides: Partial<typeof settings> = {},
  journal: Journal = (_, dispatch) => dispatch(),
): Promise<Result> {
  const config = configuration.parse({ ...settings, ...overrides })
  const input = question.parse(data)
  const call = async (
    model: string,
    slot: number,
    task: Task,
    validate: (value: unknown) => unknown,
  ) => {
    const request = { ...task, id: analysis + '-' + slot, model, input }
    const checked = await journal(request, async () =>
      validate(await bounded(ask, request, config)),
    )
    return validate(checked)
  }
  // Wait for siblings before falling back. Never dispatch another round on partial success.
  async function group<T>(run: (model: string, i: number) => Promise<T>) {
    const replies = await Promise.allSettled(config.members.map(run))
    return replies.map((r) => {
      if (r.status === 'rejected') throw Error('incomplete')
      return r.value
    })
  }
  let round: Request['round'] = 'opinion'
  try {
    const opinions = await group(
      async (model, i) =>
        (await call(model, i, { round: 'opinion' }, (raw) => {
          const c = proposal.or(abstain).parse(raw)
          if ('abstain' in c) return c
          const expected = citations(input, c.candidate)
          if (
            !c.support.length ||
            !same(c.support, expected.support) ||
            !same(c.against, expected.against)
          )
            throw Error('unsupported')
          return c
        })) as Opinion,
    )
    if (opinions.every((o) => 'abstain' in o)) return unknown
    const peers = shuffle(analysis, opinions).map((claim, i) => ({
      alias: alias.options[i],
      claim,
    }))
    round = 'review'
    const reviews = await group(async (model, i) => {
      const others = shuffle(
        analysis + i,
        peers.filter((p) => p.claim !== opinions[i]),
      )
      return (await call(model, i + opinions.length, { round: 'review', peers: others }, (raw) => {
        const review = critique.or(abstain).parse(raw)
        if (
          'scores' in review &&
          !others.every((p) => review.scores.some((s) => s.alias === p.alias))
        )
          throw Error('invalid ranking')
        return review
      })) as z.infer<typeof critique> | z.infer<typeof abstain>
    })
    const scores = shuffle(
      analysis + 'reviews',
      reviews.map((r) => ('scores' in r ? r.scores : [])),
    )
    round = 'chair'
    const raw = await call(
      config.chair,
      maxCalls - 1,
      { round: 'chair', peers, reviews: scores },
      (value) => {
        verifyChair(input, peers, scores, value)
        return value
      },
    )
    return verifyChair(input, peers, scores, raw)
  } catch {
    return { path: 'fallback', claims: [], reason: round }
  }
}
