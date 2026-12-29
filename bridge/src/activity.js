// Summarize a bounded part of the current visible screen only. A counter
// is untrusted display data, never an assertion about process completion.
function visibleProgress(terminal) {
  const b = terminal.buffer.active;
  const first = Math.max(b.baseY, b.baseY + terminal.rows - 32);
  for (let row = b.baseY + terminal.rows - 1; row >= first; row--) {
    const line = b.getLine(row);
    if (!line || line.isWrapped) continue;
    const text = line.translateToString(true, 0, 512).trim();
    const step = /^(?:progress|step|步骤|进度)(?:\s+|\s*[:：=]\s*)(\d{1,12})(?:\s*\/\s*|\s+of\s+)(\d{1,12})(?=\s|$)/iu.exec(text);
    if (step) {
      const current = Number(step[1]), total = Number(step[2]);
      if (total > 0 && current <= total) return { source: 'counter', current, total };
    }
    const fio = /^Jobs:\s+\d+\s+\(f=\d+\):\s+\[[^\]]+\]\[\s*(\d{1,3}(?:\.\d{1,3})?)%\]/.exec(text);
    if (fio && Number(fio[1]) <= 100) return { source: 'fio', percent: Number(fio[1]) };
  }
}

// Called inside the broker's authorization and disclosure boundary. A private
// session does not even publish activity timestamps or retained byte ranges.
export function activityOf(session, history) {
  if (session.isPrivate()) return;
  const progress = session.pendingBytes ? undefined : visibleProgress(session.terminal);
  const capture = history && session.output;
  return {
    revision: session.revision,
    ...(session.lastOutputAt && { lastOutputAt: new Date(session.lastOutputAt).toISOString() }),
    ...(session.pendingBytes && { pendingBytes: session.pendingBytes }),
    ...(session.outputPaused && { paused: true }),
    ...(progress && { progress }),
    ...(capture && { retained: { first: capture.first, end: capture.end, gap: capture.first > 0 } }),
  };
}
