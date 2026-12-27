import { hostname } from 'node:os';
import { env } from '../config/env.js';

export function workerPool(): string {
  if (env.ATHENA_AGENT_POOL) return env.ATHENA_AGENT_POOL;
  return env.isProduction ? 'production' : `local-${hostname()}`;
}
