import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { Theme } from '@carbon/react';
import { AIChatPage } from '../src/pages/AIChatPage';
import { AthenaContextProvider } from '../src/context/AthenaContext';
import { fillChat, installChatFixture, rejectUnexpectedCalls } from './chatFixture';
import { AppDialogHost } from '../src/components/AppDialog';
import { api } from '../src/services/api';
import './note-draft-identity';
import '../src/styles/global.scss';

const sessionId = 'think-export-fixture';
const timestamp = new Date().toISOString();
installChatFixture(sessionId, [
  { role: 'user', content: 'What changed?', timestamp },
  { role: 'assistant', content: 'The meeting moved to Thursday.', timestamp },
]);
const exported: string[] = [];
let finish: (() => void) | undefined;
api.exportSessionToThink = async id => {
  exported.push(id);
  if (exported.length === 1) {
    await new Promise<void>(resolve => { finish = resolve; });
    return { success: true, data: { noteId: 'saved-note', title: 'Meeting summary', url: '/think?noteId=saved-note' } };
  }
  return { success: false, error: { code: 'TEST', message: 'Save unavailable' } };
};
const unexpected = rejectUnexpectedCalls();
function Fixture(): React.ReactElement {
  const location = useLocation();
  return <Theme theme="g100"><AthenaContextProvider><output id="route">{location.pathname}</output>
    <AIChatPage compact fixedSessionId={sessionId} /><AppDialogHost />
  </AthenaContextProvider></Theme>;
}
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <MemoryRouter initialEntries={['/chat']}><Fixture /></MemoryRouter>
</QueryClientProvider>);
const waitFor = async (check: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (unexpected.length) throw new Error(`Unexpected export calls: ${unexpected.join(', ')}`);
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Fixture timeout');
};
const click = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!.click();
Object.assign(window, { runThinkSaveChecks: async () => {
  const originalOpen = window.open;
  window.open = () => { throw new Error('Save must not open a window'); };
  try {
    const draft = fillChat('Unsent writing');
    const checkChat = () => {
      if (document.querySelector('#route')!.textContent !== '/chat' || !draft.isConnected || draft.value !== 'Unsent writing'
          || !document.querySelector('.ai-messages')?.textContent?.includes('The meeting moved to Thursday.')) {
        throw new Error('Export lost the conversation or composer draft');
      }
    };
    const open = async () => {
      click('.ai-move__button');
      await waitFor(() => !!document.querySelector('.ai-move__go'));
      const options = document.querySelectorAll<HTMLInputElement>('.ai-move__option input');
      if (options.length !== 1 || !options[0]?.checked || !document.querySelector('.ai-move__option')?.textContent?.includes('Summary and transcript')) {
        throw new Error('Expected the supported summary and transcript export');
      }
    };
    await open();
    click('.ai-move__cancel');
    await waitFor(() => !document.querySelector('.ai-move__panel'));
    if (exported.length) throw new Error('Cancel submitted an export');
    await open();
    click('.ai-move__go');
    await waitFor(() => !!finish && !!document.querySelector('.ai-move__button:disabled') && !document.querySelector('.ai-move__button:enabled'));
    if (document.querySelector('dialog[open]')) throw new Error('Completion appeared before the export receipt');
    finish!();
    await waitFor(() => document.querySelector('dialog[open]') !== null);
    if (!document.querySelector('dialog')!.textContent!.includes('has been saved to Think')) throw new Error('Missing completion popup');
    checkChat();
    click('.kh-dialog__button'); await waitFor(() => document.querySelector('dialog[open]') === null);
    await open();
    click('.ai-move__go');
    await waitFor(() => !!document.querySelector('.ai-messages')?.textContent?.includes('Save unavailable'));
    if (document.querySelector('dialog[open]')) throw new Error('False completion on failure');
    checkChat();
    if (exported.join(',') !== `${sessionId},${sessionId}`) throw new Error('Wrong session or duplicate export');
    return ['cancel without export', 'pending export disables duplicates', 'receipt before confirmation', 'failure stays in chat', 'conversation and draft retained'];
  } finally { window.open = originalOpen; }
} });
