import type { Pool } from 'pg';
import { MS_LEARN_MCP_URL, TAVILY_MCP_URL } from '../config/constants.js';
import { ConflictError, ValidationError } from '../types/errors.js';

const MAX_ENDPOINT_URL_CHARS = 2048;

export type McpEndpointId = 'learn-mcp' | 'tavily' | 'github-mcp';

const ENDPOINTS: Record<McpEndpointId, { defaultUrl: string; hostname: string }> = {
  'learn-mcp': { defaultUrl: MS_LEARN_MCP_URL, hostname: 'learn.microsoft.com' },
  tavily: { defaultUrl: TAVILY_MCP_URL, hostname: 'mcp.tavily.com' },
  'github-mcp': { defaultUrl: 'https://api.githubcopilot.com/mcp/', hostname: 'api.githubcopilot.com' },
};
const PREFIX = 'integration:mcp-endpoint:';
const endpointOperations = new Map<McpEndpointId, Promise<void>>();

async function inEndpointOrder<T>(id: McpEndpointId, operation: () => Promise<T>): Promise<T> {
  const previous = endpointOperations.get(id) ?? Promise.resolve();
  const result = previous.then(operation);
  const finished = result.then(() => undefined, () => undefined);
  endpointOperations.set(id, finished);
  try {
    return await result;
  } finally {
    if (endpointOperations.get(id) === finished) endpointOperations.delete(id);
  }
}

export function mcpEndpointId(id: string): McpEndpointId | null {
  if (id === 'tavily-backup') return 'tavily';
  return id === 'learn-mcp' || id === 'tavily' || id === 'github-mcp' ? id : null;
}

function validateEndpoint(id: McpEndpointId, value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_ENDPOINT_URL_CHARS) throw new ValidationError('Enter a valid MCP endpoint URL.');
  let url: URL;
  try { url = new URL(value); } catch { throw new ValidationError('Enter a valid MCP endpoint URL.'); }
  if (url.protocol !== 'https:' || url.hostname !== ENDPOINTS[id].hostname || url.port || url.username || url.password || url.hash) {
    throw new ValidationError(`Use an HTTPS endpoint on ${ENDPOINTS[id].hostname}, without credentials, a port or fragment.`);
  }
  const keys = [...url.searchParams.keys()];
  if (keys.some(key => id !== 'learn-mcp' || key !== 'maxTokenBudget')
    || keys.length > 1 || (keys.length === 1 && !/^[1-9]\d*$/.test(url.searchParams.get('maxTokenBudget') ?? ''))) {
    throw new ValidationError('Only a positive maxTokenBudget query parameter is supported for Microsoft Learn. Credentials must not be in the endpoint.');
  }
  return url.toString();
}

export async function readMcpEndpoint(db: Pool, id: McpEndpointId, apply?: (endpoint: string) => void): Promise<string> {
  return inEndpointOrder(id, async () => {
    const result = await db.query<{ last_cursor: string }>('SELECT last_cursor FROM sync_state WHERE source = $1', [`${PREFIX}${id}`]);
    const endpoint = result.rows[0] ? validateEndpoint(id, result.rows[0].last_cursor) : ENDPOINTS[id].defaultUrl;
    apply?.(endpoint);
    return endpoint;
  });
}

export async function saveMcpEndpoint(db: Pool, id: McpEndpointId, value: unknown, expected: unknown): Promise<string> {
  const endpoint = validateEndpoint(id, value);
  const expectedEndpoint = validateEndpoint(id, expected);
  return inEndpointOrder(id, async () => {
    const source = `${PREFIX}${id}`;
    let result = await db.query<{ last_cursor: string }>(`UPDATE sync_state SET last_cursor=$2, updated_at=NOW()
      WHERE source=$1 AND last_cursor=$3 RETURNING last_cursor`, [source, endpoint, expectedEndpoint]);
    if (!result.rows.length && expectedEndpoint === validateEndpoint(id, ENDPOINTS[id].defaultUrl)) {
      result = await db.query<{ last_cursor: string }>(`INSERT INTO sync_state (source, last_cursor, item_count, updated_at)
        VALUES ($1, $2, 0, NOW()) ON CONFLICT (source)
        DO UPDATE SET last_cursor=EXCLUDED.last_cursor, updated_at=NOW()
        WHERE sync_state.last_cursor=$3 RETURNING last_cursor`, [source, endpoint, expectedEndpoint]);
    }
    if (!result.rows.length) throw new ConflictError('The endpoint changed. Review the current endpoint before saving your edit.', 'MCP_ENDPOINT_CONFLICT');
    return endpoint;
  });
}
