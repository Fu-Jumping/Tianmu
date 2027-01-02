// Keep the existing turn order, including local commands and folded clarification replies.
export function mergeTimeline(turns, deliveries) {
  if (!deliveries?.length) return turns
  const rows = [...new Map(deliveries.map(row => [row.key, row])).values()]
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.key.localeCompare(b.key))
  const result = []
  let i = 0
  for (const turn of turns) {
    const at = Date.parse(turn.snapshot?.createdAt)
    while (i < rows.length && Date.parse(rows[i].at) < at) result.push(rows[i++])
    result.push(turn)
  }
  return result.concat(rows.slice(i))
}

export function replyCandidates(timeline, message) {
  if (!timeline.at(-1)?.canReply || !/^(?:请|帮我|你|再)*(?:查一下|查查|怎么改|为什么|怎么处理|分析一下|看看)(?:这个|这条|这条提醒|这个问题)?[？?！!。]*$/.test(message)) return []
  return [...new Map(timeline.filter(d => d.canReply).map(d => [d.finding,d])).values()]
}
