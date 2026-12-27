import { presetDjs } from '@encore/contracts'

type CustomDjPersona = { id: string; name: string; style?: string | null; prompt?: string | null }

/**
 * The DJ's genre and persona prompt: a custom DJ's own (matched by name or
 * id), falling back to the default DJ of that name, otherwise none.
 */
export function resolveDjPersona(
  custom: readonly CustomDjPersona[],
  dj: string,
): { djStyle: string; djPrompt: string | null } {
  const preset = presetDjs.find((p) => p.dj === dj)
  const own = custom.find((d) => d.name === dj || d.id === dj)
  return {
    djStyle: own?.style || preset?.style || '',
    djPrompt: own?.prompt || preset?.prompt || null,
  }
}
