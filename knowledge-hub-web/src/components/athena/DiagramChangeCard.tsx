/**
 * components/athena/DiagramChangeCard.tsx — preview of edits Athena proposed
 * to the open diagram, with Apply / Discard. Applied through the open diagram
 * editor when it's showing (one undoable change), otherwise saved directly.
 */
import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { DiagramChange } from '../../types';
import { api } from '../../services/api';
import { getActiveDiagram } from '../../features/diagram/activeDiagram';

type Status = 'pending' | 'applying' | 'applied' | 'discarded' | 'failed';

export const DiagramChangeCard: React.FC<{ proposal: DiagramChange }> = ({ proposal }) => {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>('pending');
  const [error, setError] = useState('');

  async function apply(): Promise<void> {
    const { diagramId, expectedRevision, changes } = proposal;
    setStatus('applying');
    try {
      const editor = getActiveDiagram(diagramId);
      if (editor !== null) {
        await editor.apply(changes, expectedRevision);
      } else {
        const preview = await api.previewDiagramChanges(diagramId, expectedRevision, changes);
        if (!preview.success) throw new Error(preview.error.message);
        const saved = await api.saveDiagram(diagramId, preview.data.revision, preview.data.document);
        if (!saved.success) throw new Error(saved.error.message);
        if (preview.data.title !== undefined) {
          const renamed = await api.updateCanvas(diagramId, { title: preview.data.title });
          if (!renamed.success) throw new Error(`The shapes were updated but the rename failed: ${renamed.error.message}`);
        }
        void queryClient.invalidateQueries({ queryKey: ['canvases'] });
        void queryClient.invalidateQueries({ queryKey: ['canvas', diagramId] });
      }
      setStatus('applied');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not apply the change.');
      setStatus('failed');
    }
  }

  return (
    <div className={`note-edit-card note-edit-card--${status === 'applied' ? 'applied' : status === 'discarded' ? 'discarded' : 'pending'}`}>
      <div className="note-edit-card__head">
        <span className="note-edit-card__title">Proposed change{proposal.summary.length === 1 ? '' : 's'} to this diagram</span>
        {status === 'applied' && <span className="note-edit-card__done">Applied</span>}
        {status === 'discarded' && <span className="note-edit-card__done">Discarded</span>}
      </div>
      <ol className="note-edit-card__list">
        {proposal.summary.map((line, i) => (
          <li key={i} className="note-edit-card__item"><p className="note-edit-card__summary">{line}</p></li>
        ))}
      </ol>
      {status === 'failed' && <p className="note-edit-card__failed" role="alert">Couldn’t apply: {error}</p>}
      {(status === 'pending' || status === 'failed' || status === 'applying') && (
        <div className="note-edit-card__actions">
          <button type="button" className="ai-feedback__action" disabled={status === 'applying'} onClick={() => { void apply(); }}>
            {status === 'applying' ? 'Applying…' : 'Apply'}
          </button>
          <button type="button" className="ai-feedback__action ai-feedback__action--quiet" disabled={status === 'applying'} onClick={() => { setStatus('discarded'); }}>Discard</button>
        </div>
      )}
    </div>
  );
};
