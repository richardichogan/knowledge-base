import { connectionCredentials, credentialValue } from '../config/credentialValues.js';

const MIN_SECRET_CHARS = 8;
const SECRET_KEY = /(?:password|passwd|secret|authorization|cookie|api[-_]?key|access[-_]?token|refresh[-_]?token|client[-_]?assertion|connection[-_]?string|private[-_]?key|database_url|^sig$|^token$|accountkey)/i;
const MASK = '[REDACTED]';

export function redactTrace(value: unknown): unknown {
  const secrets = [...Object.entries(process.env)
    .filter(([name, text]) => (SECRET_KEY.test(name) || /(?:^|_)(?:TOKEN|KEY)$/.test(name)) && typeof text === 'string' && text.length >= MIN_SECRET_CHARS)
    .map(([, text]) => text!),
  ...connectionCredentials.map(entry => credentialValue(entry.envKey, process.env[entry.envKey])).filter((value): value is string => !!value && value.length >= MIN_SECRET_CHARS)];
  const text = (input: string): string => {
    let result = input;
    for (const secret of secrets) result = result.split(secret).join(MASK);
    return result
      .replace(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g, MASK)
      .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, `Bearer ${MASK}`)
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, MASK)
      .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, MASK)
      .replace(/((?:api[-_]?key|password|passwd|client[-_]?secret|access[-_]?token|refresh[-_]?token|authorization|cookie|sig|token|accountkey)\s*["']?\s*[:=]\s*["']?)([^"'\s&,;}\]]+)/gi, `$1${MASK}`)
      .replace(/(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, `$1${MASK}@`)
      .replace(/(postgres(?:ql)?:\/\/)[^/\s@]+@/gi, `$1${MASK}@`);
  };
  const visit = (item: unknown): unknown => {
    if (typeof item === 'string') {
      // Tool arguments/results and page details can themselves contain serialized JSON.
      try { return JSON.stringify(visit(JSON.parse(item))); } catch { return text(item); }
    }
    if (Array.isArray(item)) return item.map(visit);
    if (item && typeof item === 'object') {
      return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, SECRET_KEY.test(key) ? MASK : visit(child)]));
    }
    return item;
  };
  return visit(value);
}
