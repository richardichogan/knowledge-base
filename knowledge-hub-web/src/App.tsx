/**
 * Root App component — sets up routing.
 *
 * Nav structure:
 *   /discover  → DiscoverPage (inbound AI-curated feed)
 *   /plan      → PlanPage     (task board + list)
 *   /my-work   → MyWorkPage   (output feed)
 *   /think     → ThinkPage    (Notes)
 *   /library   → DocumentsPage
 *
 * AI Chat lives in a floating panel in AppShell. On phones /chat is the
 * full-screen chat app; on desktop /chat opens the floating chat over Home
 * (see docs/local-chat-app.md).
 * Old routes redirect to preserve any bookmarks.
 */

import React from 'react';
import { BrowserRouter, Route, Routes, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Theme } from '@carbon/react';
import { AppShell } from './components/AppShell';
import { AgentJobFeed } from './services/agentJobStore';
import { SignInGate } from './components/SignInGate';
import { MuralCallback } from './components/MuralIntegration';
import { NotFoundPage } from './pages/NotFoundPage';
import { GlobalContextMenuProvider } from './context/GlobalContextMenu';
import { AthenaContextProvider, useAthenaContext } from './context/AthenaContext';
import { parseChatLaunch } from './chat/chatLinks';
import { hasShareParams } from './chat/sessionLaunch';
import { isMobileViewport } from './chat/useChatViewport';
import { HomePage } from './pages/HomePage';
import { AppDialogHost } from './components/AppDialog';
import { TaskStatusChangeDialogHost } from './components/TaskStatusChangeDialog';
import { LocalFolderSync } from './components/library/LocalFoldersPanel';
import { ChatLinkReceiver } from './components/ChatLinkReceiver';
import { DesktopCommandReceiver } from './components/DesktopCommandReceiver';
import { DocumentTitleSync } from './navigation/PageTitle';
import { deferredView } from './utils/deferredView';
import { SettingsDialog } from './components/SettingsDialog';
import { settingsBackground, settingsView } from './navigation/settings';
import { BlogJobHost } from './components/discover/BlogJobHost';
import { DesktopAnnouncements } from './services/DesktopAnnouncements';

const DiscoverPage = deferredView('Discover', async () => ({ default: (await import('./pages/DiscoverPage')).DiscoverPage }));
const PlanPage = deferredView('Plan', async () => ({ default: (await import('./pages/PlanPage')).PlanPage }));
const TimelinePage = deferredView('Activity', async () => ({ default: (await import('./pages/TimelinePage')).TimelinePage }));
const NotesPage = deferredView('Think', async () => ({ default: (await import('./notes/NotesPage')).NotesPage }));
const NotePopout = deferredView('Note', async () => ({ default: (await import('./notes/NotePopout')).NotePopout }));
const DocumentsPage = deferredView('Library', async () => ({ default: (await import('./pages/DocumentsPage')).DocumentsPage }));
const IntegrationsPage = deferredView('Integrations', async () => ({ default: (await import('./pages/IntegrationsPage')).IntegrationsPage }));
const Presenter = deferredView('Presentation', async () => ({ default: (await import('./features/autocue/Presenter')).Presenter }));
const GraphPage = deferredView('Graph', async () => ({ default: (await import('./pages/GraphPage')).GraphPage }));
const AIChatPage = deferredView('Athena', async () => ({ default: (await import('./pages/AIChatPage')).AIChatPage }));
const ProjectsPage = deferredView('Workstreams', async () => ({ default: (await import('./pages/ProjectsPage')).ProjectsPage }));
const PeoplePage = deferredView('People', async () => ({ default: (await import('./pages/PeoplePage')).PeoplePage }));
const CompaniesPage = deferredView('Companies', async () => ({ default: (await import('./pages/CompaniesPage')).CompaniesPage }));
const BuildPage = deferredView('Build', async () => ({ default: (await import('./features/build/BuildPage')).BuildPage }));
const KnowledgeHealthPage = deferredView('Knowledge health', async () => ({ default: (await import('./pages/KnowledgeHealthPage')).KnowledgeHealthPage }));

/** Phones (and share-target launches) get the full-screen chat app; desktop opens the floating chat over Home. */
const ChatRoute: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { openChat } = useAthenaContext();
  const [standalone] = React.useState(() => isMobileViewport() || hasShareParams(new URLSearchParams(location.search)));
  const opened = React.useRef(false);
  React.useEffect(() => {
    if (standalone || opened.current) return;
    opened.current = true;
    openChat(parseChatLaunch(`${location.pathname}${location.search}`, window.location.origin) ?? {});
    // On desktop, chat opens over the page the user came from; a direct visit lands on Home.
    if (location.key !== 'default') void navigate(-1);
    else void navigate('/', { replace: true });
  }, [standalone, openChat, navigate, location.key, location.pathname, location.search]);
  return standalone ? <AIChatPage standalone /> : null;
};

const MyWorkPage: React.FC = () => <TimelinePage excludeSources={['discovered-article', 'email']} />;
const ThinkPage: React.FC = () => <NotesPage />;

const WorkspaceRoutes: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const view = settingsView(location.pathname, location.search);
  const background = view === undefined ? undefined : settingsBackground(location);
  const workspace = view === undefined ? location : background ?? {
    pathname: '/', search: '', hash: '', state: null, key: 'settings-home',
  };
  return <>
            <Routes location={workspace}>
              <Route path="/integrations/mural/callback" element={<MuralCallback />} />
              <Route path="/present" element={<Presenter />} />
              <Route path="/chat" element={<ChatRoute />} />
              <Route path="/think/notes/:noteId/popout" element={<NotePopout />} />
              <Route path="/" element={<AppShell />}>
                <Route index element={<HomePage />} />
                <Route path="discover" element={<DiscoverPage />} />
                <Route path="plan" element={<PlanPage />} />
                <Route path="my-work" element={<MyWorkPage />} />
                <Route path="think" element={<ThinkPage />} />
                <Route path="library" element={<DocumentsPage />} />
                <Route path="integrations" element={<IntegrationsPage />} />
                <Route path="build" element={<BuildPage />} />
                <Route path="blog-post" element={<Navigate to="/chat" replace />} />
                <Route path="graph" element={<GraphPage />} />
                <Route path="health" element={<KnowledgeHealthPage />} />
                <Route path="timeline" element={<Navigate to="/discover" replace />} />
                <Route path="search" element={<Navigate to="/discover" replace />} />
                <Route path="ai" element={<Navigate to="/discover" replace />} />
                <Route path="tasks" element={<Navigate to="/plan" replace />} />
                <Route path="calendar" element={<Navigate to="/plan" replace />} />
                <Route path="notes" element={<Navigate to="/think" replace />} />
                <Route path="projects" element={<ProjectsPage />} />
                <Route path="people" element={<PeoplePage />} />
                <Route path="companies" element={<CompaniesPage />} />
                <Route path="documents" element={<Navigate to="/library" replace />} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
    {view !== undefined && <SettingsDialog key={view} view={view}
      onClose={() => { if (background) navigate(-1); else navigate('/', { replace: true }); }} />}
  </>;
};

const App: React.FC = () => {
  return (
    <SignInGate>
      <Theme theme="g100" as="div" className="kh-app">
        <AppDialogHost />
        <TaskStatusChangeDialogHost />
        <LocalFolderSync />
        <AthenaContextProvider>
          <BrowserRouter>
            <ChatLinkReceiver />
            <DesktopCommandReceiver />
            <DocumentTitleSync />
            <DesktopAnnouncements />
            <AgentJobFeed />
            <BlogJobHost />
            <GlobalContextMenuProvider>
            <WorkspaceRoutes />
            </GlobalContextMenuProvider>
          </BrowserRouter>
        </AthenaContextProvider>
      </Theme>
    </SignInGate>
  );
};

export default App;
