import type { QueryClient } from '@tanstack/react-query'

/** Everything that can change when the evidence or the adopted policy changes. */
const REPLAY_QUERIES = [
  'decisions',
  'decision-orders',
  'order-decision',
  'order-timeline',
  'timeline-decision',
]

export function refreshReplays(client: QueryClient) {
  return Promise.all(REPLAY_QUERIES.map((key) => client.invalidateQueries({ queryKey: [key] })))
}
