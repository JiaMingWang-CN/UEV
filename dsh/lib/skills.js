import fs from 'node:fs';
import path from 'node:path';

export const SKILL_FOLDERS = Object.freeze(['understand', 'execute', 'verify', 'acceptance', 'simplify']);
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const TRUTHY = /^(?:true|yes|on|1)$/i;

function scalar(raw) {
  const value = raw.trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

/** Parse the flat YAML frontmatter UEV's SKILL.md files use. */
export function parseSkillFile(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const match = FRONTMATTER.exec(raw);
  if (!match) throw Error('UEV skill has no YAML frontmatter: ' + file);
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const entry = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (entry) meta[entry[1]] = scalar(entry[2]);
  }
  if (!meta.name || !meta.description) throw Error('UEV skill needs a name and description: ' + file);
  const content = raw.slice(match[0].length).trim();
  if (!content) throw Error('UEV skill has no body: ' + file);
  return {
    name: meta.name,
    description: meta.description,
    content,
    manualOnly: TRUTHY.test(meta['disable-model-invocation'] ?? ''),
  };
}

/** Register the bundled skills on the calling DSH scope. */
export function registerSkills(scope, packageRoot) {
  for (const folder of SKILL_FOLDERS) {
    const directory = path.join(packageRoot, 'skills', folder);
    const file = path.join(directory, 'SKILL.md');
    const skill = parseSkillFile(file);
    scope.skills.register({
      name: skill.name,
      description: skill.description,
      content: skill.content,
      path: file,
      source: 'bundled',
      provider: 'uev',
      resourceBase: { kind: 'directory', path: directory },
      invocation: { modelInvocable: !skill.manualOnly, userInvocable: true },
    });
  }
}
