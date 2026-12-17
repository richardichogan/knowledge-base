import type { Pool } from 'pg';
import { blockContentSpans, type Block } from '../utils/noteContent.js';

type Contact = { id: string; name: string };
export interface Attendee {
  name: string;
  contacts: Contact[];
  via: 'email' | 'mention' | 'name';
}
export interface MeetingRoster { attendees: Attendee[]; people: Contact[] }

const key = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ');

/** The transcript source is cleared on import. Read the saved header, never addresses from the conversation. */
export async function meetingRoster(db: Pick<Pool, 'query'>, contentType: string, blocks: unknown): Promise<MeetingRoster | undefined> {
  if (contentType !== 'meeting' || !Array.isArray(blocks)) return;
  let header: Block | undefined;
  for (const [index, block] of (blocks as Block[]).entries()) {
    if (index > 0 && block?.type === 'heading') break;
    if (block?.type !== 'paragraph') continue;
    const label = typeof block.content === 'string' ? block.content : blockContentSpans(block).map(span => span.text).join('');
    if (/^Attendees:\s*/i.test(label)) { header = block; break; }
  }
  if (!header) return;

  const { rows } = await db.query<Contact & { emails: string[] }>(
    'SELECT id::text, name, emails FROM people ORDER BY lower(name), id');
  const people = rows.map(({ id, name }) => ({ id, name }));
  const attendees: Attendee[] = [];
  let label = '';
  let linkedId = '';
  const finish = (): void => {
    const entry = label.replace(/^Attendees:\s*/i, '').trim();
    const address = /<([^\s<>@]+@[^\s<>@]+)>$/.exec(entry);
    const name = entry.slice(0, address?.index ?? entry.length).trim();
    const email = address?.[1]?.toLowerCase();
    let via: Attendee['via'] = 'mention';
    let contacts = people.filter(person => person.id === linkedId);
    if (!linkedId) {
      via = 'email';
      contacts = email ? rows.filter(row => row.emails.some(value => value.toLowerCase() === email))
        .map(({ id, name }) => ({ id, name })) : [];
      if (!contacts.length) {
        via = 'name';
        contacts = people.filter(person => key(person.name) === key(name));
      }
    }
    const display = name || contacts[0]?.name;
    if (display && !display.includes('@')) attendees.push({ name: display, contacts, via });
    label = '';
    linkedId = '';
  };
  const append = (text: string): void => {
    text.split(';').forEach((part, index) => {
      if (index) finish();
      label += part;
    });
  };
  if (typeof header.content === 'string') append(header.content);
  else if (Array.isArray(header.content)) {
    for (const span of header.content as { type?: string; props?: { entityType?: string; entityId?: string } }[]) {
      if (span?.type === 'entityMention' && span.props?.entityType === 'person' && span.props.entityId) linkedId = span.props.entityId;
      append(blockContentSpans({ content: [span] }).map(item => item.text).join(''));
    }
  }
  finish();
  return { attendees, people };
}
