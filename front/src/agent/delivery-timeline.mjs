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
