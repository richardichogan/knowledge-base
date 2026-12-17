import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

const allowed = new Set(['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT']);

export function isolatedEnvironment(parent = process.env) {
  const home = mkdtempSync(resolve(tmpdir(), 'athena-tests-'));
  process.once('exit', () => rmSync(home, { recursive: true, force: true }));
  return {
    ...Object.fromEntries(Object.entries(parent).filter(([key]) => allowed.has(key.toUpperCase()))),
    HOME: home, USERPROFILE: home,
    NODE_ENV: 'test', DATABASE_URL: 'postgresql://fixture:fixture@127.0.0.1:1/fixture',
    DOTENV_CONFIG_PATH: resolve(home, '__isolated_tests_no_dotenv__'),
  };
}
