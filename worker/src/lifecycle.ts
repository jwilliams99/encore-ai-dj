export function transition(state: unknown, event: unknown) {
  return { state, rejected: { reason: 'invalid', event } }
}
