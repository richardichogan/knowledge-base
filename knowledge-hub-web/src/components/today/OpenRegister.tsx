/**
 * components/today/OpenRegister.tsx — "Risks and issues" on Today: every open risk, issue and question across live
 * workstreams, one row per workstream. Read-only here; they are edited on the workstream.
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from '@carbon/icons-react';
import { api } from '../../services/api';
import { requireApiData } from '../../services/apiError';
import type { OpenRegister, OpenRegisterItem } from '../../types/workContext';

export const OPEN_REGISTER_KEY = ['today', 'register'] as const;
const KIND: Record<OpenRegisterItem['kind'], string> = { risk: 'Risk', issue: 'Issue', question: 'Question' };
const due = (iso: string): string => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export interface RegisterGroup { projectId: string; projectName: string; items: OpenRegisterItem[] }

export function useOpenRegister() {
  return useQuery({ queryKey: OPEN_REGISTER_KEY, queryFn: async (): Promise<OpenRegister> => requireApiData(await api.getOpenRegister()), staleTime: 60_000 });
}

/** One group per workstream, in the order the list arrives (workstream name, then soonest due). */
export function registerGroups(data: OpenRegister | undefined): RegisterGroup[] {
  const groups = new Map<string, RegisterGroup>();
  for (const item of data?.items ?? []) {
    const group = groups.get(item.projectId) ?? { projectId: item.projectId, projectName: item.projectName, items: [] };
    group.items.push(item);
    groups.set(item.projectId, group);
  }
  return [...groups.values()];
}

export function registerGroupMeta(group: RegisterGroup): string {
  const count = (kind: OpenRegisterItem['kind']): number => group.items.filter(item => item.kind === kind).length;
  return [count('risk') && plural(count('risk'), 'risk'), count('issue') && plural(count('issue'), 'issue'), count('question') && plural(count('question'), 'question')]
    .filter(Boolean).join(' · ');
}

export function registerGroupLead(group: RegisterGroup, today: string): string {
  const dated = group.items.find(item => item.dueDate !== null);
  if (!dated?.dueDate) return group.items[0]?.title ?? '';
  return `${dated.dueDate < today ? 'Overdue' : 'Next due'} ${due(dated.dueDate)}: ${dated.title}`;
}

export function registerContext(data: OpenRegister | undefined): string {
  if (!data) return 'Open risks, issues and questions: not loaded; use read_open_register.';
  if (!data.items.length) return 'Open risks, issues and questions across workstreams: none recorded.';
  return `Open risks, issues and questions across workstreams (${data.total}${data.truncated ? ', first 100 shown' : ''}; read_open_register returns them in full; they are edited on the workstream):\n${
    registerGroups(data).map(group => `- ${group.projectName} [${group.projectId}]: ${group.items.map(item => `${KIND[item.kind]}: ${item.title}${item.owner ? ` (owner ${item.owner})` : ''}${item.dueDate ? ` due ${item.dueDate}` : ''}`).join('; ')}`).join('\n')}`;
}

export function OpenRegisterDetail({ group, today, onAsk }: { group: RegisterGroup; today: string; onAsk: () => void }): React.ReactElement {
  return (
    <article className="today-brief__item today-goals">
      <div className="today-brief__item-top"><span className="today-brief__meta">{registerGroupMeta(group)}</span></div>
      <h3>{group.projectName}</h3>
      <ul className="today-proactive__rows" aria-label={`Open risks, issues and questions for ${group.projectName}`}>{group.items.map(item => <li className="today-proactive__row" key={item.id}>
        <span className="today-goals__tidy-title">{item.title}</span>
        <p className="today-brief__meta">{[KIND[item.kind], item.owner && `Owner: ${item.owner}`,
          item.dueDate && `${item.dueDate < today ? 'Overdue since' : 'Due'} ${due(item.dueDate)}`].filter(Boolean).join(' · ')}</p>
        {item.detail && <p className="today-brief__reason">{item.detail}</p>}
      </li>)}</ul>
      <p className="today-brief__meta">Saved register entries. Edit or resolve them on the workstream.</p>
      <div className="today-brief__actions">
        <Link className="today-brief__primary" to={`/projects?projectId=${encodeURIComponent(group.projectId)}`}>Open workstream <ArrowRight size={16} /></Link>
        <button type="button" className="today-brief__quiet" onClick={onAsk}>Ask Athena</button>
      </div>
    </article>
  );
}
