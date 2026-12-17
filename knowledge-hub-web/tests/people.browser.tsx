import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useSearchParams } from 'react-router-dom';
import { Theme } from '@carbon/react';
import { PeoplePage } from '../src/pages/PeoplePage';
import { AIChatPage } from '../src/pages/AIChatPage';
import type { ChatResponse } from '../src/types/ai';
import { fillChat, installChatFixture, rejectUnexpectedCalls } from './chatFixture';
import { ChatMentionSuggestions } from '../src/chat/ChatMentionSuggestions';
import { AthenaContextProvider, useAthenaContext, type AthenaPageContext } from '../src/context/AthenaContext';
import { api } from '../src/services/api';
import { EMPTY_PERSON, type Person, type AgendaItem } from '../src/types/people';
import type { Company, PersonRelationships } from '../src/types/companies';
import type { Note } from '../src/types/contentItem';
import { NoteEditor } from '../src/notes/NoteEditor';
import { fromApiNote } from '../src/notes/noteStorage';
import { AppDialogHost } from '../src/components/AppDialog';
import { entityLinkHref } from '../src/notes/entityLinks';
import type { ApiResponse } from '../src/types/apiResponse';
import './note-draft-identity';
import '../src/styles/global.scss';

const success = <T,>(data: T): ApiResponse<T> => ({ success: true, data });
let contacts: Person[] = [{ ...EMPTY_PERSON, id: '00000000-0000-4000-8000-000000000001', name: 'Example Contact',
  emails: ['example@example.com'], organisation: 'Example Org', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }];
const companies: Company[] = [];
const relationships = new Map<string, PersonRelationships>();
const agenda = new Map<string, AgendaItem>();
const sessionId = 'directory-fixture';
const turnId = 'directory-agenda-turn';
const itemText = 'Confirm the workstream';
let submissions = 0;
let agendaReads = 0;
let rejectSave = false;
const matchingPeople = (query = '') => contacts.filter(person =>
  [person.name, person.organisation, person.role, ...person.emails, person.threads, person.notes]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase()));
const matchingCompanies = (query = '') => companies.filter(company => company.name.toLowerCase().includes(query.trim().toLowerCase()));
api.getPeople = async query => success(matchingPeople(query));
api.getCompanies = async query => success(matchingCompanies(query));
api.saveCompany = async (input, id) => {
  if (id) throw new Error('This fixture only creates companies from mentions');
  const company = { ...input, id: crypto.randomUUID() };
  companies.push(company);
  return success(company);
};
api.getChatMentionTargets = async query => success([
  ...matchingPeople(query).map(person => ({ type: 'person' as const, id: person.id, title: person.name,
    detail: person.organisation, href: entityLinkHref('person', person.id) })),
  ...matchingCompanies(query).map(company => ({ type: 'company' as const, id: company.id, title: company.name,
    detail: company.description, href: entityLinkHref('company', company.id) })),
]);
api.getEntityBacklinks = async () => success({ items: [], hasMore: false });
api.getPersonRelationships = async id => success(relationships.get(id) ?? { companyId: null, assignments: [] });
api.savePersonRelationships = async (id, input) => { relationships.set(id, input); return success(input); };
api.getPersonAgenda = async id => {
  agendaReads++;
  return success([...agenda.values()].filter(item => item.personId === id));
};
api.addPersonAgendaItem = async (personId, text) => {
  const item: AgendaItem = { id: crypto.randomUUID(), personId, text, status: 'open', createdBy: 'richard',
    createdAt: new Date().toISOString(), raisedAt: null };
  agenda.set(item.id, item);
  return success(item);
};
api.setPersonAgendaItemRaised = async (id, itemId, raised) => {
  const item = agenda.get(itemId);
  if (item?.personId !== id) throw new Error('Agenda item not found');
  const updated: AgendaItem = { ...item, status: raised ? 'raised' : 'open', raisedAt: raised ? new Date().toISOString() : null };
  agenda.set(itemId, updated);
  return success(updated);
};
api.removePersonAgendaItem = async (id, itemId) => {
  if (agenda.get(itemId)?.personId !== id) throw new Error('Agenda item not found');
  return success({ deleted: agenda.delete(itemId) });
};
api.getPerson = async id => { const person = contacts.find(item => item.id === id); if (!person) throw new Error('Person not found'); return success(person); };
api.savePerson = async (input, id) => {
  if (rejectSave) throw new Error('Fixture save rejected');
  const person = { ...input, id: id ?? crypto.randomUUID(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  contacts = [...contacts.filter(item => item.id !== person.id), person]; return success(person);
};
api.deletePerson = async id => {
  await api.getPerson(id);
  contacts = contacts.filter(person => person.id !== id);
  relationships.delete(id);
  for (const item of agenda.values()) if (item.personId === id) agenda.delete(item.id);
  return success({ deleted: true });
};
api.importPeople = async people => {
  let created = 0; let updated = 0;
  for (const person of people) {
    const existing = contacts.find(item => item.emails.some(email => person.emails.includes(email)));
    await api.savePerson(person, existing?.id);
    if (existing) updated++; else created++;
  }
  return success({ created, updated });
};
api.getLinkTargets = async (query = '', type, id) => success(type && type !== 'person' ? [] : contacts
  .filter(person => (!id || person.id === id) && JSON.stringify(person).toLowerCase().includes(query.toLowerCase()))
  .map(person => ({ type: 'person', id: person.id, title: person.name, href: entityLinkHref('person', person.id) })));
api.getLinkPreview = async () => success({ summary: 'Example contact context', details: [{ label: 'Organisation', value: 'Example Org' }] });
api.getTaxonomy = async () => success([]);
api.getNoteTags = async () => success([]);
api.getProjects = async () => success([]);
api.getNoteGitHub = async () => success(null);
api.getUnlinkedNoteMentions = async () => success({ items: [], hasMore: false });
api.getConnections = async () => success({});
api.getNoteAttachments = async () => success([]);
api.setNoteEditorPresence = async (_id, _editor, _registration, open) => success({ registered: open });
api.prepareNoteEditorClose = async () => async () => true;
let savedNote: Note = {
  id: 'people-test-note', revision: 0, linkedItems: [], status: 'active', createdAt: '', updatedAt: '',
  content: JSON.stringify({ title: 'People mentions', contentType: 'note',
    contentJson: JSON.stringify([{ type: 'paragraph', content: 'Meet ' }]) }),
};
api.getNote = async id => {
  if (id !== savedNote.id) throw new Error('Note not found');
  return success(savedNote);
};
api.patchNote = async (id, content, _project, expected) => {
  if (id !== savedNote.id || expected !== savedNote.revision) throw new Error('Unexpected note or revision');
  savedNote = { ...savedNote, content, revision: (savedNote.revision ?? 0) + 1, updatedAt: new Date().toISOString() };
  return success(savedNote);
};

const notes = new URLSearchParams(location.search).has('notes');
if (!notes) installChatFixture(sessionId);
api.startChatTurn = async request => {
  submissions++;
  const ctx = request.pageContext;
  const contact = contacts[0]!;
  if (submissions !== 1 || request.sessionId !== sessionId || ctx?.type !== 'person' || ctx.id !== contact.id
      || !ctx.detail || JSON.parse(ctx.detail).person?.name !== contact.name || !request.message.includes(itemText)) {
    unexpectedCalls.push('invalid or repeated agenda request');
    throw new Error('Unexpected agenda request');
  }
  return success({ sessionId, turnId });
};
const unexpectedCalls = rejectUnexpectedCalls();

let page: AthenaPageContext | null = null;
let selectedId: string | null = null;
function Composer(): React.ReactElement {
  const { pageContext } = useAthenaContext();
  const [params] = useSearchParams();
  useEffect(() => {
    page = pageContext;
    selectedId = params.get('personId');
  }, [pageContext, params]);
  const [input, setInput] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  return <div className="people-page">
    <label>Chat mention fixture</label><div className="ai-input-field">
      <ChatMentionSuggestions input={input} textarea={ref} onChange={setInput} onProject={() => { throw new Error('Unexpected project choice'); }} />
      <textarea id="people-chat" className="ai-input-textarea" ref={ref} value={input} onChange={event => { setInput(event.target.value); }} />
    </div>
    <output id="people-chat-value">{input}</output>
    <AIChatPage compact fixedSessionId={sessionId} pageContext={pageContext ?? undefined} />
  </div>;
}
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={client}>
  <Theme theme="g100"><MemoryRouter><AthenaContextProvider><AppDialogHost />
    {notes ? <NoteEditor doc={fromApiNote(savedNote)} onSaved={() => {}} />
      : <><PeoplePage /><Composer /></>}
  </AthenaContextProvider></MemoryRouter></Theme>
</QueryClientProvider>);

async function waitFor(step: string, condition: () => boolean): Promise<void> {
  for (let i = 0; i < 250; i++) {
    if (unexpectedCalls.length) throw new Error(`Unexpected People calls: ${unexpectedCalls.join(', ')}`);
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error(`People fixture timed out: ${step}`);
}

function fill(input: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function runPeopleChecks(): Promise<string[]> {
  const contact = contacts[0]!;
  const draft = 'Unsent name';
  const search = document.querySelector<HTMLInputElement>('.people-page__search input')!;
  const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.people-page button')]
    .find(item => item.textContent === label && !item.disabled);
  const savedContext = (editing: boolean) => {
    if (selectedId !== contact.id || page?.type !== 'person' || page.id !== contact.id || !page.detail) return false;
    const detail = JSON.parse(page.detail);
    return detail.editing === editing && detail.person?.id === contact.id && detail.person.name === contact.name
      && detail.person.emails[0] === contact.emails[0] && !page.detail.includes(draft);
  };
  fill(search, '  EXAMPLE@EXAMPLE.COM  ');
  await waitFor('alias search', () => page?.type === 'people' && !!page.detail
    && JSON.parse(page.detail).search === search.value.trim() && JSON.parse(page.detail).matches === 1);
  document.querySelector<HTMLButtonElement>('.people-page__person')!.click();
  await waitFor('selected saved context', () => savedContext(false) && !!button('Edit person'));

  await waitFor('empty agenda and chat', () => agendaReads > 0 && client.isFetching({ queryKey: ['person-agenda'] }) === 0
    && document.querySelector<HTMLTextAreaElement>('#ai-chat-input')?.disabled === false);
  const readsBefore = agendaReads;
  const originalFetch = window.fetch;
  const reply = 'Added to the contact agenda.';
  const item: AgendaItem = { id: crypto.randomUUID(), personId: contact.id, text: itemText, status: 'open',
    createdBy: 'athena', createdAt: new Date().toISOString(), raisedAt: null };
  window.fetch = async input => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.endsWith(`/api/ai/chat/turns/${turnId}/events`) || submissions !== 1 || agenda.size !== 0) {
      unexpectedCalls.push('unexpected chat stream');
      throw new Error('Unexpected chat stream');
    }
    agenda.set(item.id, item);
    const data: ChatResponse = { reply, sessionId, assistantMessageId: 'agenda-reply', pendingActions: [],
      sources: ['manage_person_agenda'], contextUsed: { turnId, found: [], auto: [], project: null,
        instructions: 0, inView: contact.name, outputs: 0, decisions: 0, screens: 0 } };
    return new Response(`data: ${JSON.stringify({ type: 'done', data })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
  };
  const hasReceipt = () => {
    const rows = document.querySelectorAll('.people-page__agenda-item');
    return rows.length === 1 && !!rows[0]?.textContent?.includes(item.text) && rows[0].textContent.includes('Added by Athena');
  };
  try {
    const input = fillChat(`Add this to the contact agenda: ${itemText}`);
    await new Promise(resolve => requestAnimationFrame(resolve));
    input.form!.requestSubmit();
    await waitFor('chat completion and one attributed agenda receipt', () => hasReceipt() && agendaReads > readsBefore
      && !!document.querySelector('.ai-messages')?.textContent?.includes(reply));
    if (submissions !== 1 || agenda.size !== 1 || !agenda.has(item.id)) throw new Error('Agenda action was replayed');
  } finally { window.fetch = originalFetch; }
  button('Edit person')!.click();
  await waitFor('edit context', () => savedContext(true));
  const name = document.querySelector<HTMLInputElement>('.people-page__form input[required]')!;
  fill(name, draft);
  fill(search, 'no-such-contact');
  await waitFor('narrowed list', () => !!document.querySelector('.people-page__list')?.textContent?.includes('No matching people.'));
  await client.invalidateQueries({ queryKey: ['person', contact.id] });
  if (!name.isConnected || name.value !== draft || !savedContext(true)) throw new Error('Refresh lost the draft or changed the selected contact');
  rejectSave = true;
  try {
    button('Save person')!.click();
    await waitFor('failed save', () => !!document.querySelector('.people-page__notice[role="alert"]') && !!button('Cancel'));
    if (!name.isConnected || name.value !== draft || contacts[0] !== contact || !savedContext(true)) {
      throw new Error('Rejected save changed the record, the draft or Athena context');
    }
  } finally { rejectSave = false; }
  button('Cancel')!.click();
  await waitFor('saved contact restored', () => savedContext(false) && hasReceipt() && agenda.size === 1);
  return ['alias search', 'stable selection and saved Athena context', 'agenda refresh without replay', 'draft survives filtering, refresh and rejected save'];
}
if (!notes) Object.assign(window, { runPeopleChecks });
