// Copies the diagram icon catalogue (kept with the backend, which also needs it for Athena)
// into the web app's public/ folder so Vite serves it statically. Runs before web dev and build.
import { cp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'knowledge-hub-backend', 'src', 'diagramIcons');
const target = join(root, 'knowledge-hub-web', 'public', 'diagram-icons');
await rm(target, { recursive: true, force: true });
await cp(source, target, { recursive: true });
