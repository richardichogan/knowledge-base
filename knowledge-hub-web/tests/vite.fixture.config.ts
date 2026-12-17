import { defineConfig } from 'vite';
import appConfig from '../vite.config';

export default defineConfig({
  ...appConfig,
  // Do not inherit application dotenv files or the development API/auth proxy.
  envDir: 'tests/.fixture-env',
  server: { strictPort: true },
  cacheDir: 'node_modules/.vite-browser-fixtures',
});
