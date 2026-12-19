export const SYNTHETIC_FRONTEND_ORIGIN = 'https://athena.example.invalid';

/** Simulates the frontend shell, not the existence or contents of a saved note. */
export function syntheticThinkPage(url: URL, method: string, active: boolean): Response | undefined {
  if (!active || url.origin !== SYNTHETIC_FRONTEND_ORIGIN || url.pathname !== '/think' || method.toUpperCase() !== 'GET') return;
  return new Response('<title>Think</title>', { status: 200 });
}
