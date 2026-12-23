/** Where links and pop-ups from the Athena page are allowed to go. */

/** Microsoft sign-in pages MSAL opens in a pop-up. */
const SIGN_IN_HOSTS = new Set([
  'login.microsoftonline.com', 'login.live.com', 'login.windows.net', 'account.live.com',
  'mysignins.microsoft.com',
]);

export type WindowOpenDecision = 'athena' | 'sign-in' | 'blank' | 'external' | 'deny';

export type LaunchMode = 'workspace' | 'chat';

/** `--chat` (from shortcuts made by older versions) opens Athena with the floating chat open. */
export function launchMode(args: readonly string[]): LaunchMode {
  return args.includes('--chat') ? 'chat' : 'workspace';
}

/** `/chat?…` on the Athena site, as a path to open in the main window's floating chat; otherwise null. */
export function chatLinkPath(url: string, athenaOrigin: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== athenaOrigin || parsed.pathname !== '/chat') return null;
  return `${parsed.pathname}${parsed.search}`;
}

const APP_PAGES = ['/plan', '/think', '/today', '/discover', '/library', '/projects', '/my-work', '/people', '/companies',
  '/build', '/graph', '/health', '/integrations'];
/** Athena routes that are their own window (note pop-outs, sign-in callbacks), never the main window. */
const OWN_WINDOW = [/^\/think\/notes\/[^/]+\/popout$/, /^\/integrations\/[^/]+\/callback$/];

/** A page of the full Athena app (Think, Plan, People…), as a path to show in the main window; otherwise null. */
export function appLinkPath(url: string, athenaOrigin: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== athenaOrigin || OWN_WINDOW.some(route => route.test(parsed.pathname))) return null;
  const page = parsed.pathname === '/' || APP_PAGES.some(p => parsed.pathname === p || parsed.pathname.startsWith(`${p}/`));
  return page ? `${parsed.pathname}${parsed.search}${parsed.hash}` : null;
}

export function classifyUrl(url: string, athenaOrigin: string): WindowOpenDecision {
  if (url === '' || url === 'about:blank') return 'blank';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'deny';
  }
  if (parsed.origin === athenaOrigin) return 'athena';
  if (parsed.protocol === 'https:' && SIGN_IN_HOSTS.has(parsed.hostname)) return 'sign-in';
  if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') return 'external';
  return 'deny';
}

/** Only the Athena site itself may use the desktop bridge. */
export function isAthenaFrame(frameUrl: string | undefined, athenaOrigin: string): boolean {
  if (frameUrl === undefined) return false;
  try {
    return new URL(frameUrl).origin === athenaOrigin;
  } catch {
    return false;
  }
}
