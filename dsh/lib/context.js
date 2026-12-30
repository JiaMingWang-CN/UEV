/** Small shared helpers for reading the live DSH agent/session context. */

export function isSubagent(agent) {
  if (!agent || typeof agent !== 'object') return true;
  if (agent.isSubagent === true) return true;
  const header = agent.session?.header;
  if (!header || typeof header !== 'object') return false;
  if (header.origin === 'subagent') return true;
  return typeof header.delegationDepth === 'number' && header.delegationDepth > 0;
}

/** The session's committed working directory, falling back to its header or the process. */
export function sessionDirectory(ctx, session) {
  try {
    const wd = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined;
    if (wd && typeof wd.get === 'function' && session) {
      const dir = wd.get(session);
      if (typeof dir === 'string' && dir) return dir;
    }
  } catch {}
  const fallback = session?.header?.cwd;
  return typeof fallback === 'string' && fallback ? fallback : process.cwd();
}
