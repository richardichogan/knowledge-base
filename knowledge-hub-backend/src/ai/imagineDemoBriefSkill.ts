import type { SkillContract } from './skillConfig.js';

export function validateImagineDemoBrief(content: string, contract: SkillContract): void {
  if (!/^# IMAGINE demo brief:/m.test(content)) return;
  let previous = -1;
  for (const [index, heading] of contract.headings.entries()) {
    const position = content.indexOf(`## ${index + 1}. ${heading}`);
    if (position <= previous) throw new Error(`IMAGINE brief requires section ${index + 1}: ${heading}, in order.`);
    previous = position;
  }
  const tables = content.split('\n').filter(line => line.trim().startsWith('|'))
    .map(line => line.replace(/\s*\|\s*/g, '|').trim());
  for (const row of contract.tableRows) {
    const expected = row.replace(/\s*\|\s*/g, '|').trim();
    if (!tables.some(line => line.startsWith(expected))) throw new Error(`IMAGINE brief is missing required table content: ${row}`);
  }
  const buildIndex = content.indexOf('## Build instruction', previous);
  const normalize = (text: string): string => text.replace(/^>\s?/gm, '').replace(/\s+/g, ' ').trim();
  if (buildIndex === -1 || normalize(content.slice(buildIndex + '## Build instruction'.length)) !== normalize(contract.buildInstruction)) {
    throw new Error('IMAGINE brief must end with the complete configured Build instruction.');
  }
}
