import { useCallback, useRef, useState, type RefObject } from 'react'

// Runs a pure state machine (global rule IMPLICIT_STATE_MACHINES.md) inside a
// component. The state is applied at once, so a timer or player callback that
// fires before the next render reads it through `current`, as the refs it
// replaces did. A rejected event leaves the state alone and goes to
// `onRejected`, so it is never silently dropped.
export type Rejection<E> = { reason: 'invalid' | 'stale'; event: E }
export type Transition<S, E> = (state: S, event: E) => { state: S; rejected?: Rejection<E> }

export function useMachine<S, E>(
  transition: Transition<S, E>,
  initial: S,
  onRejected: (rejected: Rejection<E>, state: S) => void,
): { state: S; current: RefObject<S>; dispatch: (event: E) => ReturnType<Transition<S, E>> } {
  const current = useRef(initial)
  const [state, setState] = useState(initial)
  const report = useRef(onRejected)
  report.current = onRejected
  const dispatch = useCallback(
    (event: E) => {
      const result = transition(current.current, event)
      if (result.rejected) report.current(result.rejected, current.current)
      else if (result.state !== current.current) {
        current.current = result.state
        setState(result.state)
      }
      return result
    },
    [transition],
  )
  return { state, current, dispatch }
}
