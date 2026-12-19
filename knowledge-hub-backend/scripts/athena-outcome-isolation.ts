export const SYNTHETIC_FRONTEND_ORIGIN = 'https://athena.example.invalid';

// Top-level routes the web app serves (knowledge-hub-web/src/App.tsx); Athena links to these in replies.
const APP_ROUTES: ReadonlySet<string> = new Set(['/think', '/plan', '/discover', '/my-work', '/library', '/build',
  '/projects', '/people', '/companies', '/graph', '/health', '/chat', '/integrations']);

/** Simulates the frontend shell, not the existence or contents of a saved note or task. */
export function syntheticAppPage(url: URL, method: string, active: boolean): Response | undefined {
  if (!active || url.origin !== SYNTHETIC_FRONTEND_ORIGIN || !APP_ROUTES.has(url.pathname) || method.toUpperCase() !== 'GET') return;
  return new Response('<title>Athena</title>', { status: 200 });
}
