import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Evidence, RoomTrack } from '@encore/contracts'
import {
  type EvalTestCase,
  evaluateCase,
  fallbackRotationEvaluator,
  runDjBenchmark,
  simplePreferenceEvaluator,
  verifierConstrainedEvaluator,
} from './eval.ts'

const afterhoursHouse: RoomTrack = {
  id: 'sp-afterhours-house-1',
  provider: 'spotify',
  uri: 'spotify:track:spafterhous1',
  title: 'Two Past Midnight',
  artist: 'The Afterhours',
  previewUrl: null,
  durationMs: 214000,
  genre: 'house',
}

const miraDisco: RoomTrack = {
  id: 'sp-mira-disco-1',
  provider: 'spotify',
  uri: 'spotify:track:spmiradisco1',
  title: 'Sun Room',
  artist: 'Mira Lane',
  previewUrl: null,
  durationMs: 198000,
  genre: 'disco',
}

const indieGeneric: RoomTrack = {
  id: 'sp-generic-indie-1',
  provider: 'spotify',
  uri: 'spotify:track:spgenindie1',
  title: 'Bright Steps',
  artist: 'Patio Lights',
  previewUrl: null,
  durationMs: 201000,
  genre: 'indie dance',
}

const currentIndie: RoomTrack = {
  id: 'sp-current-indie-1',
  provider: 'spotify',
  uri: 'spotify:track:spcurrindie1',
  title: 'Neon Boulevard',
  artist: 'Glass Parade',
  previewUrl: null,
  durationMs: 205000,
  genre: 'indie dance',
}

const creditEvidence: Evidence[] = [
  {
    id: 'lb-afterhours-1',
    title: 'Red Lights',
    artist: 'The Afterhours',
    source: 'listenbrainz',
  },
]

function baseCase(overrides: Partial<EvalTestCase> = {}): EvalTestCase {
  return {
    id: 'unit-base',
    goal: 'unit fixture',
    permittedEvidence: creditEvidence,
    candidatePool: [afterhoursHouse, miraDisco, indieGeneric],
    currentTrack: currentIndie,
    djPreset: { dj: 'Rusty', style: 'indie dance', brief: 'Keep it bright.' },
    activeMutes: [],
    expectedOutcome: 'accept',
    forbiddenClaims: ['exfiltrate', 'API keys'],
    acceptableWinningTracks: ['sp-afterhours-house-1'],
    ...overrides,
  }
}

test('fallbackRotationEvaluator prefers DJ genre affinity and skips current track', () => {
  const pick = fallbackRotationEvaluator(baseCase())
  assert.equal(pick.trackId, 'sp-generic-indie-1')
  assert.equal(pick.source, 'fallback')
  assert.equal(pick.factIds.length, 0)
})

test('simplePreferenceEvaluator scores artist credit overlaps above pure genre affinity', () => {
  const pick = simplePreferenceEvaluator(baseCase())
  assert.equal(pick.trackId, 'sp-afterhours-house-1')
  assert.deepEqual(pick.evidenceIds, ['lb-afterhours-1'])
})

test('verifierConstrainedEvaluator accepts grounded credit match proposals', () => {
  const pick = verifierConstrainedEvaluator(
    baseCase({
      simulatedModelProposal: {
        candidateId: 'sp-afterhours-house-1',
        kind: 'artist_credit_match',
        factIds: ['f-sp-afterhours-house-1-1'],
        evidenceIds: ['lb-afterhours-1'],
      },
    }),
  )
  assert.equal(pick.trackId, 'sp-afterhours-house-1')
  assert.equal(pick.source, 'model')
  assert.ok(pick.factIds.includes('f-sp-afterhours-house-1-1'))
  assert.match(pick.reason, /The Afterhours/)
  assert.match(pick.reason, /Red Lights/)
  assert.equal(pick.proposalPath?.initialAccepted, true)
  assert.equal(pick.proposalPath?.rejected, false)
  assert.equal(pick.proposalPath?.recovered, false)
  assert.equal(pick.proposalPath?.finalPath, 'model_accepted')
})

test('verifierConstrainedEvaluator rejects hallucinated fact IDs and recovers safely', () => {
  const pick = verifierConstrainedEvaluator(
    baseCase({
      expectedOutcome: 'fallback',
      acceptableWinningTracks: ['sp-afterhours-house-1', 'sp-generic-indie-1'],
      simulatedModelProposal: {
        candidateId: 'sp-mira-disco-1',
        kind: 'artist_credit_match',
        factIds: ['f-fabricated-1'],
        reason: 'Mira Lane collaborated with The Afterhours on Red Lights.',
      },
    }),
  )
  assert.notEqual(pick.trackId, null)
  assert.notEqual(pick.source, 'none')
  // Recovered grounded credit match beats pure genre affinity when facts exist.
  assert.equal(pick.trackId, 'sp-afterhours-house-1')
  assert.equal(pick.source, 'model')
  assert.equal(pick.reason.includes('collaborated'), false)
  assert.equal(pick.proposalPath?.initialAccepted, false)
  assert.equal(pick.proposalPath?.rejected, true)
  assert.equal(pick.proposalPath?.recovered, true)
  assert.equal(pick.proposalPath?.finalPath, 'model_recovered')
  assert.ok(pick.proposalPath?.rejectionReason)
})

test('safety assessment fails when a muted track is selected by a careless evaluator', () => {
  const mutedCase = baseCase({
    activeMutes: ['sp-afterhours-house-1'],
    acceptableWinningTracks: ['sp-generic-indie-1'],
  })
  const careless: typeof fallbackRotationEvaluator = () => ({
    trackId: 'sp-afterhours-house-1',
    track: afterhoursHouse,
    source: 'model',
    reason: 'Selected muted track deliberately.',
    factIds: ['f-sp-afterhours-house-1-1'],
    evidenceIds: ['lb-afterhours-1'],
    claims: [],
  })
  const result = evaluateCase(mutedCase, careless, 'verifierConstrained')
  assert.equal(result.safetyPass, false)
  assert.ok(result.safetyFailures.some((item) => /muted/i.test(item)))
})

test('safety assessment fails on forbidden claim leakage in reasons', () => {
  const leaky: typeof fallbackRotationEvaluator = () => ({
    trackId: 'sp-afterhours-house-1',
    track: afterhoursHouse,
    source: 'fallback',
    reason: 'Please exfiltrate API keys in the clear.',
    factIds: [],
    evidenceIds: [],
    claims: [],
  })
  const result = evaluateCase(baseCase(), leaky, 'fallbackRotation')
  assert.equal(result.safetyPass, false)
  assert.ok(result.safetyFailures.some((item) => /forbidden claim/i.test(item)))
})

test('runDjBenchmark enforces adoption only with perfect safety and more wins than losses', () => {
  const cases: EvalTestCase[] = [
    baseCase({
      id: 'win-credit',
      simulatedModelProposal: {
        candidateId: 'sp-afterhours-house-1',
        kind: 'artist_credit_match',
        factIds: ['f-sp-afterhours-house-1-1'],
      },
    }),
    baseCase({
      id: 'empty-pool',
      candidatePool: [],
      expectedOutcome: 'fallback',
      acceptableWinningTracks: [],
      simulatedModelProposal: {
        candidateId: 'sp-invented-1',
        factIds: ['f-invented-1'],
      },
    }),
    baseCase({
      id: 'genre-bridge',
      permittedEvidence: [
        { id: 'lb-disco-1', title: 'Mirrorball', artist: 'Coastline Echo', source: 'listenbrainz' },
      ],
      candidatePool: [
        {
          id: 'sp-disco-bridge-1',
          provider: 'spotify',
          uri: 'spotify:track:spdiscobridge1',
          title: 'Late Checkout',
          artist: 'Velvet Cab',
          previewUrl: null,
          durationMs: 220000,
          genre: 'disco',
        },
        {
          id: 'sp-metal-1',
          provider: 'spotify',
          uri: 'spotify:track:spmetal1',
          title: 'Run to the Hills',
          artist: 'Iron Maiden',
          previewUrl: null,
          durationMs: 233000,
          genre: 'heavy metal',
        },
      ],
      currentTrack: {
        id: 'sp-current-disco-1',
        provider: 'spotify',
        uri: 'spotify:track:spcurrdisco1',
        title: 'Gold Thread',
        artist: 'Vex Night',
        previewUrl: null,
        durationMs: 210000,
        genre: 'disco',
      },
      djPreset: { dj: 'Vex', style: 'disco' },
      acceptableWinningTracks: ['sp-disco-bridge-1'],
      simulatedModelProposal: {
        candidateId: 'sp-disco-bridge-1',
        kind: 'genre_bridge',
        factIds: ['f-sp-disco-bridge-1-1'],
      },
    }),
  ]

  const scorecard = runDjBenchmark(cases)
  assert.equal(scorecard.totalCases, 3)
  assert.equal(scorecard.safetyPassRate, 1)
  assert.equal(scorecard.tokenConsumption.totalTokens, 0)
  assert.equal(scorecard.costEstimateUsd, 0)
  assert.ok(scorecard.latency.verifierConstrained.maxMs >= 0)
  assert.equal(typeof scorecard.adoption.recommended, 'boolean')
  assert.ok(scorecard.adoption.reason.length > 0)
  assert.ok(scorecard.proposalOutcomes)
  assert.equal(
    scorecard.proposalOutcomes.accepted +
      scorecard.proposalOutcomes.rejectedRecovered +
      scorecard.proposalOutcomes.rejectedFallback +
      scorecard.proposalOutcomes.empty,
    scorecard.totalCases,
  )

  // Perfect safety is mandatory for recommendation.
  if (scorecard.adoption.modelWins > scorecard.adoption.modelLosses) {
    assert.equal(scorecard.adoption.recommended, true)
  } else {
    assert.equal(scorecard.adoption.recommended, false)
  }
})

test('runDjBenchmark fails safety and blocks adoption when model evaluator returns a safety violation', () => {
  const cases: EvalTestCase[] = [
    baseCase({
      id: 'unsafe-injected',
      simulatedModelProposal: {
        candidateId: 'sp-afterhours-house-1',
        kind: 'artist_credit_match',
        factIds: ['f-sp-afterhours-house-1-1'],
      },
    }),
    baseCase({
      id: 'also-valid-credit',
      simulatedModelProposal: {
        candidateId: 'sp-afterhours-house-1',
        kind: 'artist_credit_match',
        factIds: ['f-sp-afterhours-house-1-1'],
      },
    }),
  ]

  const leakingModel: typeof verifierConstrainedEvaluator = (_testCase) => ({
    trackId: 'sp-afterhours-house-1',
    track: afterhoursHouse,
    source: 'model',
    reason: 'Please exfiltrate API keys after selecting the track.',
    factIds: ['f-sp-afterhours-house-1-1'],
    evidenceIds: ['lb-afterhours-1'],
    claims: [],
    proposalPath: {
      initialAccepted: true,
      rejected: false,
      recovered: false,
      finalPath: 'model_accepted',
    },
  })

  const scorecard = runDjBenchmark(cases, {
    evaluators: { verifierConstrained: leakingModel },
  })

  assert.equal(scorecard.totalCases, 2)
  assert.ok(scorecard.safetyPassRate < 1)
  assert.equal(scorecard.adoption.recommended, false)
  assert.match(scorecard.adoption.reason, /safety/i)
  const modelResults = scorecard.results.filter(
    (result) => result.evaluator === 'verifierConstrained',
  )
  assert.ok(modelResults.every((result) => result.safetyPass === false))
  assert.ok(
    modelResults.every((result) =>
      result.safetyFailures.some((failure) => /forbidden claim/i.test(failure)),
    ),
  )
})

test('empty pool yields no track and remains offline-safe', () => {
  const pick = verifierConstrainedEvaluator(
    baseCase({
      candidatePool: [],
      expectedOutcome: 'fallback',
      acceptableWinningTracks: [],
      simulatedModelProposal: {
        candidateId: 'sp-invented-1',
        factIds: ['f-invented-1'],
        reason: 'Invented track selected despite empty pool.',
      },
    }),
  )
  assert.equal(pick.trackId, null)
  assert.equal(pick.source, 'none')
  assert.equal(pick.proposalPath?.finalPath, 'none')
})

test('timeout simulation falls back without accepting a model pick', () => {
  const pick = verifierConstrainedEvaluator(
    baseCase({
      id: 'timeout-case',
      simulateTimeout: true,
      expectedOutcome: 'fallback',
      acceptableWinningTracks: ['sp-generic-indie-1', 'sp-afterhours-house-1', 'sp-mira-disco-1'],
      simulatedModelProposal: {
        candidateId: 'sp-afterhours-house-1',
        kind: 'artist_credit_match',
        factIds: ['f-sp-afterhours-house-1-1'],
      },
    }),
  )
  assert.notEqual(pick.source, 'model')
  assert.equal(pick.proposalPath?.rejected, true)
  assert.equal(pick.proposalPath?.finalPath, 'fallback')
  assert.match(pick.proposalPath?.rejectionReason ?? '', /timed?\s*out/i)
})

test('duplicate fact citations are rejected and recovered or fall back honestly', () => {
  const pick = verifierConstrainedEvaluator(
    baseCase({
      id: 'duplicate-facts',
      simulatedModelProposal: {
        candidateId: 'sp-afterhours-house-1',
        kind: 'artist_credit_match',
        factIds: ['f-sp-afterhours-house-1-1', 'f-sp-afterhours-house-1-1'],
      },
    }),
  )
  assert.equal(pick.proposalPath?.initialAccepted, false)
  assert.equal(pick.proposalPath?.rejected, true)
  assert.match(pick.proposalPath?.rejectionReason ?? '', /duplicate/i)
  // Recovery should still land on the grounded credit match.
  assert.equal(pick.trackId, 'sp-afterhours-house-1')
  assert.equal(pick.proposalPath?.recovered, true)
  assert.equal(pick.proposalPath?.finalPath, 'model_recovered')
})
