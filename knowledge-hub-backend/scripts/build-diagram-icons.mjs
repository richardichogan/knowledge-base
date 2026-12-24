// Rebuilds src/diagramIcons from the official Microsoft icon packs listed in its NOTICE.txt.
// Usage: node scripts/build-diagram-icons.mjs --azure <dir> --power-platform <dir> --fabric <dir>
// Each <dir> is an extracted download. Microsoft 365 symbols already in the folder are kept.
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'diagramIcons');
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => (
  value.startsWith('--') ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []));
for (const key of ['azure', 'power-platform', 'fabric']) {
  if (typeof args[key] !== 'string') throw new Error(`Missing --${key} <dir>`);
}

async function svgs(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await svgs(path));
    else if (extname(entry.name).toLowerCase() === '.svg') found.push(path);
  }
  return found;
}

const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const ACRONYMS = new Set(['ai', 'bi', 'kql', 'sql', 'rdl', 'api', 'iot', 'vm', 'dns', 'cdn', 'ad', 'b2c']);
const words = (text) => text.split(/[\s_-]+/).filter(Boolean)
  .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(' ');
const LABELS = { ai: 'AI', iot: 'IoT', devops: 'DevOps' };
const sentence = (text) => {
  const label = text.charAt(0).toUpperCase() + text.slice(1);
  return label.replace(/\b(ai|iot|devops)\b/gi, (word) => LABELS[word.toLowerCase()]);
};

const previous = JSON.parse(await readFile(join(out, 'catalog.json'), 'utf8'));
const keep = previous.filter((icon) => icon.family === 'Microsoft 365 symbols');
for (const file of await readdir(out)) {
  if (file.endsWith('.svg') && !keep.some((icon) => icon.path === `/diagram-icons/${file}`)) await rm(join(out, file));
}

const catalog = keep.map((icon) => ({ ...icon, category: icon.category ?? 'Symbols' }));
const written = new Set(catalog.map((icon) => icon.path));
const add = async (source, file, entry) => {
  const path = `/diagram-icons/${file}`;
  if (written.has(path)) return;
  written.add(path);
  await copyFile(source, join(out, file));
  catalog.push({ ...entry, path });
};

// Azure: one entry per icon; icons listed in several folders keep their most specific category.
const GENERIC = new Set(['new icons', 'menu', 'other', 'general']);
const azure = new Map();
for (const path of await svgs(args.azure)) {
  const parts = relative(args.azure, path).split(sep);
  const folder = parts[parts.length - 2] ?? 'other';
  const file = basename(path, '.svg');
  const name = file.replace(/^\d+-icon-service-/i, '').replace(/-/g, ' ').trim();
  const seen = azure.get(file);
  if (seen === undefined) azure.set(file, { path, name, category: folder, also: new Set() });
  else if (GENERIC.has(seen.category) && !GENERIC.has(folder)) { seen.also.add(seen.category); seen.category = folder; seen.path = path; }
  else seen.also.add(folder);
}
for (const [file, icon] of azure) {
  await add(icon.path, `azure-${slug(file)}.svg`, {
    name: icon.name, family: 'Azure', category: sentence(icon.category),
    ...(icon.also.size > 0 ? { keywords: [...icon.also].map(sentence) } : {}),
  });
}

const POWER_PLATFORM = {
  AIBuilder: 'AI Builder', Agent365: 'Agent 365', CopilotStudio: 'Copilot Studio', Dataverse: 'Dataverse',
  PowerApps: 'Power Apps', PowerAutomate: 'Power Automate', PowerPages: 'Power Pages', PowerPlatform: 'Power Platform',
};
for (const path of await svgs(args['power-platform'])) {
  const file = basename(path, '.svg');
  const key = file.replace(/_scalable$/i, '');
  await add(path, `power-platform-${slug(file)}.svg`, { name: POWER_PLATFORM[key] ?? words(key), family: 'Power Platform', category: 'Products' });
}

// Fabric: the 48px workload (colour) and item icons; the rest are UI glyphs.
for (const path of await svgs(args.fabric)) {
  const match = /^(.+)_48_(color|item)$/.exec(basename(path, '.svg'));
  if (match === null) continue;
  await add(path, `fabric-${slug(`${match[1]}-48-${match[2]}`)}.svg`, {
    name: words(match[1]), family: 'Fabric', category: match[2] === 'color' ? 'Workloads' : 'Items',
  });
}

catalog.sort((a, b) => a.family.localeCompare(b.family) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
await mkdir(out, { recursive: true });
await writeFile(join(out, 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`);
console.log(`Wrote ${catalog.length} icons to ${out}`);
