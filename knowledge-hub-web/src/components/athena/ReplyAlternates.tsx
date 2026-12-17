/**
 * components/athena/ReplyAlternates.tsx — "Ask another model" under one of
 * Athena's replies: re-answer the same question with GPT-4o, GPT-5.4 or
 * GPT-6 Astra, compare the answers as tabs, and "Use this
 * one" to make an alternative the answer the chat continues from.
 */
import React, { useEffect, useRef, useState } from 'react';
import { InlineLoading } from '@carbon/react';
import { ChevronDown } from '@carbon/icons-react';
import { api } from '../../services/api';
import { followAlternateTurn, TurnStoppedError } from '../../services/chatTurns';
import type { ChatAlternate, ModelChoiceApi } from '../../types';
import { renderAssistantMessage } from './renderReply';
import { useAnchoredPopovers } from '../../hooks/useAnchoredPopovers';

interface ReplyAlternatesProps {
  sessionId: string;
  messageId: string;
  alternates: ChatAlternate[];
  models: ModelChoiceApi[];
  renderContext: Parameters<typeof renderAssistantMessage>[1];
  /** A new alternative arrived. */
  onAdded: (alt: ChatAlternate) => void;
  /** "Use this one" swapped it in: the reply's new text, and the refreshed alternatives. */
  onUsed: (messageId: string, content: string) => void;
}

export const ReplyAlternates: React.FC<ReplyAlternatesProps> = ({ sessionId, messageId, alternates, models, renderContext, onAdded, onUsed }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [running, setRunning] = useState<{ label: string; activity: string } | null>(null);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const menuRoot = useRef<HTMLSpanElement>(null);
  useAnchoredPopovers(menuRoot, menuOpen ? '.ai-alts__menu' : null, true);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: MouseEvent): void => {
      if (event.target instanceof Node && !menuRoot.current?.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => { document.removeEventListener('mousedown', close); };
  }, [menuOpen]);

  useEffect(() => () => { controllerRef.current?.abort(); }, [sessionId, messageId]);

  const ask = (model: ModelChoiceApi): void => {
    setMenuOpen(false);
    setError(null);
    setRunning({ label: model.label, activity: 'Starting' });
    const controller = new AbortController();
    controllerRef.current = controller;
    void api.askAnotherModel(sessionId, messageId, model.id)
      .then((start) => {
        if (!start.success) throw new Error(start.error.message);
        const target = { sessionId, messageId, model: model.id, alternateId: start.data.alternateId };
        return followAlternateTurn(start.data.turnId, target, {
          onActivity: (activity) => { setRunning((r) => (r === null ? r : { ...r, activity })); },
          // Tool preambles and repair drafts may be reset; show only the accepted result.
          onText: () => {},
        }, controller.signal);
      })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (!result.success) throw new Error(result.error.message);
        const alt: ChatAlternate = { ...result.data, createdAt: new Date().toISOString() };
        onAdded(alt);
        setSelected(alt.id);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || err instanceof TurnStoppedError) return;
        console.error('[Athena] Alternative answer unavailable', err);
        setError(`I couldn’t confirm the reply from ${model.label}. Reopen the chat to check for it.`);
      })
      .finally(() => { if (controllerRef.current === controller) setRunning(null); });
  };

  const shown = alternates.find((a) => a.id === selected) ?? (selected === null ? undefined : alternates[alternates.length - 1]);

  const switchAnswer = async (answer: ChatAlternate): Promise<void> => {
    if (switching || running) return;
    setError(null);
    setSwitching(true);
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const result = await api.useAlternate(answer.id);
      if (controller.signal.aborted) return;
      if (!result.success || result.data.messageId !== messageId || result.data.content !== answer.content) {
        throw new Error('The switch receipt did not match the selected answer.');
      }
      setSelected(null);
      onUsed(messageId, result.data.content);
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error('[Athena] Could not confirm the chosen alternative', err);
      setError('I couldn’t confirm the switch. Reopen the chat to check which answer is saved.');
    } finally {
      if (controllerRef.current === controller) setSwitching(false);
    }
  };

  return (
    <div className="ai-alts">
      <div className="ai-alts__bar">
        {alternates.length > 0 && (
          <div className="ai-alts__tabs" role="tablist" aria-label="Other answers">
            {alternates.map((a) => (
              <button
                key={a.id}
                type="button"
                role="tab"
                aria-selected={shown?.id === a.id}
                className={`ai-alts__tab${shown?.id === a.id ? ' ai-alts__tab--on' : ''}`}
                onClick={() => { setSelected(shown?.id === a.id ? null : a.id); }}
              >
                {a.label}
              </button>
            ))}
          </div>
        )}
        <span className="ai-alts__ask" ref={menuRoot} onKeyDown={event => {
          if (event.key === 'Escape' && menuOpen) {
            event.preventDefault(); event.stopPropagation(); setMenuOpen(false);
            menuRoot.current?.querySelector('button')?.focus();
          }
        }}>
          <button
            type="button"
            className="ai-alts__ask-btn"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            disabled={running !== null || switching}
            onClick={() => { setMenuOpen((o) => !o); }}
          >
            Ask another model <ChevronDown size={12} aria-hidden="true" />
          </button>
          {menuOpen && (
            <ul className="ai-alts__menu" role="menu">
              {models.map((m) => (
                <li key={m.id} role="none">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={m.current === true}
                    title={m.current === true ? 'This model wrote the reply above — pick a different one to compare' : undefined}
                    onClick={() => { ask(m); }}
                  >
                    {m.label}{m.current === true && <span className="ai-alts__menu-note"> — wrote this reply</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </span>
      </div>

      {running !== null && (
        <div className="ai-alts__panel" aria-live="polite">
          <div className="ai-alts__panel-head">{running.label}</div>
          <InlineLoading description={`${running.activity}…`} />
        </div>
      )}
      {error !== null && <p className="ai-alts__error" role="alert">{error}</p>}

      {running === null && shown !== undefined && (
        <div className="ai-alts__panel">
          <div className="ai-alts__panel-head">
            {shown.label}{shown.model === 'original' ? ' — the answer you replaced' : ''}
            <button
              type="button"
              className="ai-output__primary ai-alts__use"
              disabled={switching}
              aria-busy={switching}
              onClick={() => { void switchAnswer(shown); }}
            >
              Use this one
            </button>
          </div>
          <div
            className="ai-bubble-text ai-bubble-text--md"
            // eslint-disable-next-line react/no-danger
            dangerouslySetInnerHTML={{ __html: renderAssistantMessage(shown.content, renderContext) }}
          />
        </div>
      )}
    </div>
  );
};
