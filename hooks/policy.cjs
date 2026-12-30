'use strict';
// Deliberately limited to direct destructive Git invocations. Not a shell parser.
const risky = /(?:^|[;&|\r\n])\s*git(?:\.exe)?\s+(?:push\b[^\r\n;&|]*\s(?:--force(?:-with-lease)?(?:=\S+)?|-f|\+\S+)(?=\s|$|[;&|])|reset\b[^\r\n;&|]*\s--hard\b|clean\b[^\r\n;&|]*\s(?:--force|-[a-zA-Z]*f[a-zA-Z]*)\b)/i;

// Whether one shell command contains a destructive direct git invocation.
// Simple previews (--dry-run, clean -n, push --force --dry-run) stay allowed.
function blocks(command) {
  if (typeof command !== 'string' || !command) return false;
  return command.split(/[;&|\r\n]/).some(part => {
    if (!risky.test(part)) return false;
    // Only exempt standalone flags before the path separator in simple previews.
    const flags = part.split(/\s+--(?:\s|$)/, 1)[0].trim().split(/\s+/);
    if (flags[1] === 'reset' || /['"$\x60\\]/.test(part)) return true;
    return !flags.some(arg => arg === '--dry-run' || arg === '-n' || (flags[1] === 'clean' && /^-[dfinqxX]*n[dfinqxX]*$/.test(arg)));
  });
}

module.exports = { blocks };
