import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ChatOutputsTab } from '../src/components/athena/ChatOutputsTab';
import { AppDialogHost } from '../src/components/AppDialog';
import { AthenaContextProvider } from '../src/context/AthenaContext';
import { api } from '../src/services/api';
import '../src/styles/global.scss';

const now = new Date().toISOString();
const previous = '# IMAGINE demo brief: Earlier version\n\nEarlier decision.';
const brief = '# IMAGINE demo brief: Claims Recovery\n\n## 1. Business problem and demonstrable outcome\n\nFull brief export sentinel.\n\n> Use the `evidence-led-demo` skill.';
let copied = '';
let clipboardFail = false;
let exportContent = '';
let exportName = '';
api.listChatOutputs = async () => ({ success: true, data: [{
  id: 'brief-output', sessionId: 'brief-chat', title: 'Claims Recovery', kind: 'spec', format: 'markdown', version: 2, updatedAt: now,
}] });
api.getChatOutput = async () => ({ success: true, data: {
  id: 'brief-output', sessionId: 'brief-chat', title: 'Claims Recovery', kind: 'spec', format: 'markdown', version: 2, updatedAt: now,
  versions: [{ version: 1, content: previous, author: 'athena', note: null, createdAt: now },
    { version: 2, content: brief, author: 'user', note: null, createdAt: now }],
} });
Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
  writeText: async (text: string) => { if (clipboardFail) throw new Error('Permission denied'); copied = text; },
} });
const realCreateUrl = URL.createObjectURL;
URL.createObjectURL = (blob: Blob): string => { void blob.text().then(text => { exportContent = text; }); return realCreateUrl(blob); };
const realClick = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function (): void {
  if (this.download !== '') { exportName = this.download; return; }
  realClick.call(this);
};

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><AthenaContextProvider>
      <ChatOutputsTab sessionId="brief-chat" refreshKey={0} />
      <AppDialogHost />
    </AthenaContextProvider></MemoryRouter>
  </QueryClientProvider>,
);
async function waitFor(check: () => boolean): Promise<void> {
  for (let i = 0; i < 250; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
  throw new Error('IMAGINE fixture timed out');
}
function check(value: boolean, message: string): void { if (!value) throw new Error(message); }
async function runImagineBriefChecks(): Promise<string[]> {
  const download = '[title="Download Markdown brief for GHCP"]';
  await waitFor(() => document.querySelector(download) !== null);
  const copy = document.querySelector<HTMLButtonElement>('.ai-output__btn[title="Copy"]')!;
  copy.click();
  await waitFor(() => copied === brief);
  clipboardFail = true;
  copy.click();
  await waitFor(() => document.querySelector('.ai-output__export-error') !== null);
  document.querySelector<HTMLButtonElement>(download)!.click();
  await waitFor(() => exportContent === brief && exportName === 'claims-recovery.md');
  check(document.querySelector('.ai-output__brief-path')?.textContent?.includes('docs/prds/') === true, 'Repository placement guidance');
  const version = document.querySelector<HTMLSelectElement>('.ai-output__version select')!;
  version.value = '1';
  version.dispatchEvent(new Event('change', { bubbles: true }));
  await waitFor(() => document.querySelector('.ai-output__brief-path')?.textContent?.includes('earlier-version.md') === true);
  document.querySelector<HTMLButtonElement>(download)!.click();
  await waitFor(() => exportContent === previous && exportName === 'earlier-version.md');
  return ['copy exact Markdown', 'clipboard error', 'download latest and selected earlier Markdown with matching filenames'];
}
Object.assign(window, { runImagineBriefChecks });
