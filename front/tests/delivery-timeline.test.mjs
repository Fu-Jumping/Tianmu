import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeTimeline, replyCandidates } from '../src/agent/delivery-timeline.mjs'

test('deliveries merge across overlapping pages without becoming runs or changing turn order', () => {
  const turn = { runId: 'run', snapshot: { createdAt: '2027-01-02T02:00:00Z' } }
  const earlier = { key: 'a', at: '2027-01-02T01:00:00Z' }
  const newer = { key: 'b', at: '2027-01-02T03:00:00Z', unread: true }
  const read = { ...newer, unread: false }
  const tied = { ...read, key: 'c' }
  assert.deepEqual(mergeTimeline([turn], [tied, newer, earlier, read]), [earlier, turn, read, tied])
  assert.deepEqual(mergeTimeline([], [earlier]), [earlier])
})

test('short follow-ups target only the latest reminder and distinguish findings across videos', () => {
  const first = { finding: 'a:1', sequence: 1, canReply: true }
  const latest = { ...first, sequence: 2 }
  const other = { ...first, finding: 'b:1' }
  assert.deepEqual(replyCandidates([first, latest], '帮我查一下'), [latest])
  assert.deepEqual(replyCandidates([first, other], '怎么改？'), [first, other])
  assert.deepEqual(replyCandidates([first, { runId: 'chat' }], '为什么'), [])
  assert.deepEqual(replyCandidates([first], '分析一下视频2'), [])
})
