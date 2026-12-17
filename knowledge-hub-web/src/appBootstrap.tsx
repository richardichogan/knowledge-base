/**
 * App bootstrap — mounts React after authentication callbacks are excluded.
 */

import React, { useState } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { ViewBoundary } from './utils/deferredView';
import './styles/global.scss';
import './styles/workspaces.scss';
import './styles/scrollbars.scss';
import './styles/controls.scss';

// Unregister stale service workers — they cause blank-page / fetch-fail issues
// when the dev server port changes between sessions. Production keeps the
// pass-through /sw.js that index.html registers, which Android needs to install the app.
if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then((regs) => {
    for (const reg of regs) {
      const keep = !import.meta.env.DEV && (reg.active?.scriptURL.includes('/sw.js') ?? false);
      if (!keep) void reg.unregister().catch((error: unknown) => { console.warn('[Bootstrap] Could not remove a stale service worker:', error); });
    }
  }, (error: unknown) => { console.warn('[Bootstrap] Could not check service workers:', error); });
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60_000,        // data is fresh for 5 minutes
      gcTime: 10 * 60_000,          // keep in cache for 10 minutes
      retry: 1,                     // 1 retry only — fail fast, don't spin forever
      retryDelay: 1_000,            // fixed 1s delay before retry
      refetchOnWindowFocus: false,  // don't refetch just because user clicks the tab
      refetchOnReconnect: false,    // don't refetch on network reconnect
    },
  },
});

const root = document.getElementById('root');
if (root === null) throw new Error('Root element not found');

/** Last-resort catch for a render failure outside any page's own boundary, so Athena never goes blank. */
function AppBoundary({ children }: { children: React.ReactNode }): React.ReactElement {
  const [attempt, setAttempt] = useState(0);
  return <ViewBoundary key={attempt} name="Athena" hint="Retry to reopen Athena." onRetry={() => { setAttempt(value => value + 1); }}>
    {children}
  </ViewBoundary>;
}

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AppBoundary>
        <App />
      </AppBoundary>
    </QueryClientProvider>
  </React.StrictMode>,
);
