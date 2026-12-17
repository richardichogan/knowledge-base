import React from 'react';
import { AppDialog } from './AppDialog';
import { deferredView } from '../utils/deferredView';
import type { SettingsView } from '../navigation/settings';
import { useLocation } from 'react-router-dom';

const Memory = deferredView('Memory', async () => ({ default: (await import('../pages/MemoryPage')).MemoryPage }));
const Connections = deferredView('Sync history', async () => ({ default: (await import('../pages/TimelinePage')).TimelinePage }));
const RepoMappings = deferredView('Repository mappings', async () => ({ default: (await import('./ProjectsModal')).ProjectsModal }));
const Jobs = deferredView('Jobs', async () => ({ default: (await import('../pages/JobsPage')).JobsPage }));
const Learning = deferredView('Quick learning', async () => ({ default: (await import('../pages/LearningPage')).LearningPage }));
const Publishing = deferredView('Publishing', async () => ({ default: (await import('./discover/DiscoverPublishing')).DiscoverPublishing }));
const Skills = deferredView('Skills', async () => ({ default: (await import('../pages/SkillsPage')).SkillsPage }));
const Agents = deferredView('Agents', async () => ({ default: (await import('../pages/AgentsPage')).AgentsPage }));
const Sources = deferredView('Discovery sources', async () => ({ default: (await import('./discover/DiscoverSources')).DiscoverSources }));

const TITLES: Record<SettingsView, string> = {
  memory: 'Memory', instructions: 'Instructions', rules: 'Rules', skills: 'Skills', agents: 'Agents', sync: 'Sync history', 'repo-projects': 'Repository mappings', jobs: 'Jobs', learning: 'Quick learning', publishing: 'Publishing', 'discovery-sources': 'Discovery sources',
};

export function SettingsDialog({ view, onClose }: { view: SettingsView; onClose: () => void }): React.ReactElement {
  const location = useLocation();
  if (view === 'publishing') return <Publishing onClose={onClose} initialSettingsOpen={new URLSearchParams(location.search).get('settings') === '1'} />;
  if (view === 'repo-projects') return <RepoMappings open onClose={onClose} />;
  return <AppDialog title={TITLES[view]} onClose={onClose} settings actions={
    <button type="button" className="kh-dialog__button" onClick={onClose}>Done</button>
  }>
    {(view === 'memory' || view === 'instructions' || view === 'rules') && <Memory embedded category={view} initialAgent={view === 'instructions' ? new URLSearchParams(location.search).get('agent') ?? '' : ''} initialFeature={view === 'instructions' ? new URLSearchParams(location.search).get('feature') ?? '' : ''} />}
    {view === 'skills' && <Skills />}
    {view === 'agents' && <Agents />}
    {view === 'sync' && <Connections settingsOnly />}
    {view === 'jobs' && <Jobs onClose={onClose} />}
    {view === 'learning' && <Learning />}
    {view === 'discovery-sources' && <Sources embedded />}
  </AppDialog>;
}
