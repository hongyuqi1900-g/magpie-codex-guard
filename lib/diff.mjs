// Fast bounded line-level & inline token-level diff generator for UI display.

function splitLines(s) {
  return String(s ?? "").split("\n")
}

export function diffInline(beforeLine, afterLine) {
  if (beforeLine === afterLine) {
    return { before: [{ type: "eq", text: beforeLine }], after: [{ type: "eq", text: afterLine }] }
  }
  const a = tokenize(beforeLine)
  const b = tokenize(afterLine)
  if (a.length * b.length > 60000) {
    return {
      before: [{ type: "del", text: beforeLine }],
      after: [{ type: "add", text: afterLine }],
    }
  }
  const ops = lcsDiff(a, b)
  const before = []
  const after = []
  for (const op of ops) {
    if (op.type === "eq") {
      pushChunk(before, "eq", op.value)
      pushChunk(after, "eq", op.value)
    } else if (op.type === "del") {
      pushChunk(before, "del", op.value)
    } else if (op.type === "add") {
      pushChunk(after, "add", op.value)
    }
  }
  return { before, after }
}

function tokenize(line) {
  return String(line).match(/\s+|[^\s\w]+|\w+/g) || []
}

function pushChunk(list, type, text) {
  if (!text) return
  const last = list[list.length - 1]
  if (last && last.type === type) last.text += text
  else list.push({ type, text })
}

function lcsDiff(a, b) {
  let start = 0
  let endA = a.length
  let endB = b.length
  while (start < endA && start < endB && a[start] === b[start]) start++
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }

  const out = []
  for (let i = 0; i < start; i++) out.push({ type: "eq", value: a[i] })

  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  const n = midA.length
  const m = midB.length

  if (n === 0) {
    for (const v of midB) out.push({ type: "add", value: v })
  } else if (m === 0) {
    for (const v of midA) out.push({ type: "del", value: v })
  } else {
    const dp = new Uint32Array((n + 1) * (m + 1))
    const stride = m + 1
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * stride + j] = midA[i] === midB[j]
          ? dp[(i + 1) * stride + (j + 1)] + 1
          : Math.max(dp[(i + 1) * stride + j], dp[i * stride + (j + 1)])
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        out.push({ type: "eq", value: midA[i] })
        i++
        j++
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        out.push({ type: "del", value: midA[i] })
        i++
      } else {
        out.push({ type: "add", value: midB[j] })
        j++
      }
    }
    while (i < n) out.push({ type: "del", value: midA[i++] })
    while (j < m) out.push({ type: "add", value: midB[j++] })
  }

  for (let i = endA; i < a.length; i++) out.push({ type: "eq", value: a[i] })
  return out
}

export function computeLineDiff(beforeText, afterText, { contextLines = 2 } = {}) {
  const a = splitLines(beforeText)
  const b = splitLines(afterText)
  if (beforeText === afterText) {
    return {
      changed: false,
      changedLines: 0,
      rows: a.slice(0, 200).map((line, i) => ({
        kind: "eq",
        leftNo: i + 1,
        rightNo: i + 1,
        left: [{ type: "eq", text: line }],
        right: [{ type: "eq", text: line }],
      })),
    }
  }

  const ops = a.length * b.length > 120000 ? linearLineDiff(a, b) : lcsDiff(a, b)
  const allRows = []
  let leftNo = 1
  let rightNo = 1
  let i = 0
  let changedLines = 0

  while (i < ops.length) {
    if (ops[i].type === "eq") {
      allRows.push({
        kind: "eq",
        leftNo: leftNo++,
        rightNo: rightNo++,
        left: [{ type: "eq", text: ops[i].value }],
        right: [{ type: "eq", text: ops[i].value }],
      })
      i++
      continue
    }
    const dels = []
    const adds = []
    while (i < ops.length && ops[i].type === "del") dels.push(ops[i++].value)
    while (i < ops.length && ops[i].type === "add") adds.push(ops[i++].value)
    const maxLen = Math.max(dels.length, adds.length)
    changedLines += maxLen
    for (let k = 0; k < maxLen; k++) {
      const hasL = k < dels.length
      const hasR = k < adds.length
      if (hasL && hasR) {
        const inline = diffInline(dels[k], adds[k])
        allRows.push({ kind: "mod", leftNo: leftNo++, rightNo: rightNo++, left: inline.before, right: inline.after })
      } else if (hasL) {
        allRows.push({ kind: "del", leftNo: leftNo++, rightNo: null, left: [{ type: "del", text: dels[k] }], right: [] })
      } else {
        allRows.push({ kind: "add", leftNo: null, rightNo: rightNo++, left: [], right: [{ type: "add", text: adds[k] }] })
      }
    }
  }

  const keep = new Uint8Array(allRows.length)
  for (let idx = 0; idx < allRows.length; idx++) {
    if (allRows[idx].kind !== "eq") {
      const from = Math.max(0, idx - contextLines)
      const to = Math.min(allRows.length - 1, idx + contextLines)
      for (let p = from; p <= to; p++) keep[p] = 1
    }
  }
  const compactRows = []
  let skipped = 0
  for (let idx = 0; idx < allRows.length; idx++) {
    if (keep[idx]) {
      if (skipped > 0) {
        compactRows.push({ kind: "gap", skipped })
        skipped = 0
      }
      compactRows.push(allRows[idx])
    } else {
      skipped++
    }
  }
  if (skipped > 0) compactRows.push({ kind: "gap", skipped })

  return {
    changed: true,
    changedLines,
    totalRows: allRows.length,
    compactRows,
    rows: allRows.length <= 400 ? allRows : compactRows,
  }
}

function linearLineDiff(a, b) {
  const ops = []
  const max = Math.max(a.length, b.length)
  for (let i = 0; i < max; i++) {
    if (i < a.length && i < b.length) {
      if (a[i] === b[i]) ops.push({ type: "eq", value: a[i] })
      else {
        ops.push({ type: "del", value: a[i] })
        ops.push({ type: "add", value: b[i] })
      }
    } else if (i < a.length) ops.push({ type: "del", value: a[i] })
    else ops.push({ type: "add", value: b[i] })
  }
  return ops
}
