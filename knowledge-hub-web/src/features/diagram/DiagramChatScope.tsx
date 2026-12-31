import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Close } from '@carbon/icons-react';
import type { AthenaPageContext } from '../../context/AthenaContext';
import { useAthenaContext } from '../../context/AthenaContext';
import { AthenaMark } from '../../components/athena/AthenaMark';
import { ThinkAthenaPanel } from '../../notes/ThinkAthenaPanel';

interface ChatTarget {
  key: string; element: HTMLDivElement; context: AthenaPageContext;
  prompt: { prompt: string; sequence: number } | undefined;
}
interface Scope { update: (target: ChatTarget) => void; remove: (key: string) => void; open: () => void }
const DiagramChatContext = createContext<Scope | null>(null);
export function useDiagramChatScope(): Scope | null { return useContext(DiagramChatContext); }

export function DiagramChatProvider({ children, popup = false }: { children: React.ReactNode; popup?: boolean }): React.ReactElement {
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.className = 'dg-chat-host';
    return element;
  });
  const [chat, setChat] = useState<{ targets: ChatTarget[]; last: ChatTarget | null }>({ targets: [], last: null });
  const [open, setOpen] = useState(false);
  const { registerAthenaLauncher } = useAthenaContext();
  const scope = useMemo<Scope>(() => ({
    update: target => { setChat(current => {
      const targets = current.targets.some(item => item.key === target.key)
        ? current.targets.map(item => item.key === target.key ? target : item) : [...current.targets, target];
      return { targets, last: targets[targets.length - 1] ?? current.last };
    }); },
    remove: key => { setChat(current => {
      const targets = current.targets.filter(item => item.key !== key);
      return { targets, last: targets[targets.length - 1] ?? current.last };
    }); },
    open: () => { setOpen(true); },
  }), []);
  const active = chat.targets[chat.targets.length - 1];
  const activeElement = active?.element;
  const last = chat.last;
  useLayoutEffect(() => {
    if (activeElement) {
      if (host.parentElement !== activeElement) activeElement.appendChild(host);
    }
    else host.remove();
  }, [host, activeElement]);
  useEffect(() => {
    if (!popup) return;
    return registerAthenaLauncher(() => { setOpen(true); });
  }, [popup, registerAthenaLauncher]);
  useEffect(() => {
    if (!popup || !open) return;
    const frame = window.requestAnimationFrame(() => { host.querySelector<HTMLTextAreaElement>('textarea')?.focus(); });
    return () => { window.cancelAnimationFrame(frame); };
  }, [popup, open, host]);
  useEffect(() => {
    if (!popup) return;
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        setOpen(value => !value);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); };
  }, [popup]);
  // A stable portal container preserves the actual chat component, draft and live turn.
  return <DiagramChatContext.Provider value={scope}>
    {children}
    {last && createPortal(popup ? <>
      {!open && <button type="button" className="kh-athena-launcher" aria-label="Open Athena" title="Open Athena (⌘J / Ctrl+J)"
        onClick={() => { setOpen(true); }}><AthenaMark state="resting" size={30} /></button>}
      <div hidden={!open}>
        <div className="ai-float-panel" role="dialog" aria-label="Athena">
          <div className="ai-float-panel__header">
            <span className="ai-float-panel__title">Athena</span>
            <span className="ai-float-panel__context-badge" title={last.context.title}>{last.context.title}</span>
            <button type="button" className="ai-float-panel__close" aria-label="Close Athena" onClick={() => { setOpen(false); }}><Close size={16} /></button>
          </div>
          <div className="ai-float-panel__body dg-popup-chat">
            <p className="dg-athena__hint">{last.context.saveState === 'saved'
              ? 'Athena reads saved shapes, descriptions and connectors, and can compare other diagrams.'
              : 'Changes are not saved yet. Athena can only read the last saved diagram.'}</p>
            <ThinkAthenaPanel pageContext={last.context} promptRequest={last.prompt} />
          </div>
        </div>
      </div>
    </> : <ThinkAthenaPanel pageContext={last.context} promptRequest={last.prompt} />, host)}
  </DiagramChatContext.Provider>;
}

export function DiagramChatTarget({ context, prompt, visible, popup = false }: {
  context: AthenaPageContext; prompt: ChatTarget['prompt']; visible: boolean; popup?: boolean;
}): React.ReactElement {
  const scope = useContext(DiagramChatContext);
  const key = useId();
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (visible && element.current) scope?.update({ key, element: element.current, context, prompt });
    else scope?.remove(key);
  }, [scope, key, context, prompt, visible]);
  useEffect(() => () => { scope?.remove(key); }, [scope, key]);
  return <div className={`dg-chat-target${popup ? ' dg-chat-target--popup' : ''}`} ref={element} />;
}
