import {
  Home, Compass, CalendarTools, Idea, Portfolio, Activity, Book,
  Network_3, MachineLearningModel, Renew, Tag, Settings, Code, Analytics, UserMultiple, Building,
} from '@carbon/icons-react';

export type NavigationAction = 'tags' | 'repo-tags';
export interface NavigationDestination {
  id: string;
  label: string;
  icon: typeof Home;
  path?: string;
  action?: NavigationAction;
  description?: string;
}
export interface NavigationGroup {
  label: string;
  items: NavigationDestination[];
}

export const PRIMARY_DESTINATIONS: NavigationDestination[] = [
  { id: 'today', path: '/', label: 'Today', icon: Home },
  { id: 'discover', path: '/discover', label: 'Discover', icon: Compass },
  { id: 'plan', path: '/plan', label: 'Plan', icon: CalendarTools },
  { id: 'think', path: '/think', label: 'Think', icon: Idea },
  { id: 'build', path: '/build', label: 'Build', icon: Code },
];

export const TOOL_GROUPS: NavigationGroup[] = [
  { label: 'Context and records', items: [
    { id: 'learning', path: '/learn', label: 'Quick learning', icon: Book, description: 'Five-question Microsoft and GitHub quizzes with official-source explanations' },
    { id: 'people', path: '/people', label: 'People', icon: UserMultiple, description: 'Contacts, organisations and working relationships' },
    { id: 'companies', path: '/companies', label: 'Companies', icon: Building, description: 'Company pages, people and programme relationships' },
    { id: 'activity', path: '/my-work', label: 'Activity', icon: Activity, description: 'Application activity and connected systems' },
    { id: 'sources', path: '/library', label: 'Documents', icon: Book, description: 'GitHub, OneDrive, uploaded and local documents' },
    { id: 'graph', path: '/graph', label: 'Knowledge graph', icon: Network_3, description: 'Inspect connections across Athena' },
  ] },
  { label: 'Athena configuration', items: [
    { id: 'memory', path: '/memory', label: 'Memory', icon: MachineLearningModel, description: 'Manage what Athena remembers' },
    { id: 'instructions', path: '/instructions', label: 'Instructions', icon: Book, description: 'Guidance for Athena and specialist agents' },
    { id: 'rules', path: '/rules', label: 'Rules', icon: Settings, description: 'Mandatory constraints and application safeguards' },
    { id: 'agents', path: '/agents', label: 'Agents', icon: UserMultiple, description: 'Athena agents, specialists and their guidance' },
    { id: 'skills', path: '/skills', label: 'Skills', icon: MachineLearningModel, description: 'Athena skill catalogue' },
  ] },
  { label: 'Management', items: [
    { id: 'discovery-sources', path: '/discover?sources=1', label: 'Discovery sources', icon: Compass, description: 'Manage feeds and video sources used in Discover' },
    { id: 'jobs', path: '/jobs', label: 'Jobs', icon: CalendarTools, description: 'Scheduled prompts, imports, publishing and audit history' },
    { id: 'publishing', path: '/publishing', label: 'Publishing', icon: Book, description: 'Drafts, approvals, post scheduling and delivery history' },
    { id: 'projects', path: '/projects', label: 'Workstreams', icon: Portfolio, description: 'Workstream setup, goals and cockpit' },
    { id: 'integrations', path: '/integrations', label: 'Integrations', icon: Settings, description: 'MCP, API, OneDrive, local folders and Stream Deck connections' },
    { id: 'sync', path: '/my-work?sync=1', label: 'Sync history', icon: Renew, description: 'Inspect source synchronisation and run history' },
    { id: 'tags', action: 'tags', label: 'Tag Manager', icon: Tag, description: 'Manage tags and review suggestions' },
    { id: 'health', path: '/health', label: 'Knowledge health', icon: Analytics, description: 'AI usage, sync runs and index freshness' },
  ] },
];

export function matchesDestination(pathname: string, path: string): boolean {
  const base = path.split('?')[0]!;
  return pathname === base || (base !== '/' && pathname.startsWith(`${base}/`));
}

export function selectedTool(pathname: string, search: string): NavigationDestination | undefined {
  const items = TOOL_GROUPS.flatMap((group) => group.items);
  if (pathname === '/my-work' && new URLSearchParams(search).get('sync') === '1') {
    return items.find((item) => item.id === 'sync');
  }
  if (pathname === '/discover' && new URLSearchParams(search).get('sources') === '1') {
    return items.find((item) => item.id === 'discovery-sources');
  }
  return items.find((item) => item.path !== undefined && !item.path.includes('?') && matchesDestination(pathname, item.path));
}
