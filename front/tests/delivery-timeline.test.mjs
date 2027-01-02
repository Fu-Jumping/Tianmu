import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeTimeline } from '../src/agent/delivery-timeline.mjs'

test('deliveries merge across overlapping pages without becoming runs or changing turn order', () => {
  const turn = { runId: 'run', snapshot: { createdAt: '2027-01-02T02:00:00Z' } }
  const earlier = { key: 'a', at: '2027-01-02T01:00:00Z' }
  const newer = { key: 'b', at: '2027-01-02T03:00:00Z', unread: true }
  const read = { ...newer, unread: false }
  const tied = { ...read, key: 'c' }
  assert.deepEqual(mergeTimeline([turn], [tied, newer, earlier, read]), [earlier, turn, read, tied])
  assert.deepEqual(mergeTimeline([], [earlier]), [earlier])
})
