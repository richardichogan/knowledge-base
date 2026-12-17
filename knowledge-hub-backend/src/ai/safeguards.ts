export interface ApplicationSafeguard {
  id: string;
  name: string;
  description: string;
}

export function listApplicationSafeguards(): ApplicationSafeguard[] {
  return [
    { id: 'memory-conflicts', name: 'Memory edit protection',
      description: 'Memory updates require the current revision. On a compatible backend, shared drafts and active edit leases block conflicting Athena mutations.' },
    { id: 'watchlist-conflicts', name: 'Watchlist edit protection',
      description: 'On a compatible backend, protected edits and shared drafts block conflicting watchlist saves. Shared-draft proposals require confirmation and reject stale drafts or a different active editor.' },
    { id: 'github-mcp-read-only', name: 'Read-only GitHub MCP',
      description: 'The GitHub MCP client permits only its listed read tools and requests the server’s read-only mode.' },
    { id: 'mcp-endpoints', name: 'MCP endpoint restrictions',
      description: 'Configured Learn, Tavily and GitHub MCP endpoints must use HTTPS and their approved provider host; credentials are not allowed in their URLs.' },
    { id: 'job-confirmation', name: 'Scheduled job proposals',
      description: 'Athena’s job and built-in schedule save actions require confirmation; the existing pause action is direct.' },
    { id: 'publishing-commitments', name: 'Publishing delivery protection',
      description: 'Scheduled Discover publishing checks the assigned draft version and account. A changed or withdrawn approval, an open editor, or an unresolved delivery blocks a conflicting send.' },
    { id: 'development-scheduling', name: 'Local scheduling',
      description: 'Automatic scheduling and managed job execution are disabled on development servers.' },
  ];
}
