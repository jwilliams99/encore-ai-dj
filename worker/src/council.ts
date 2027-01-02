// Empty baseline for the test-first council contract.
export const settings = {}
export const question = { parse: (data: unknown) => data }
export function simulate() {
  return { abstain: true }
}
export async function council() {
  return { path: 'unknown', claims: [] }
}
