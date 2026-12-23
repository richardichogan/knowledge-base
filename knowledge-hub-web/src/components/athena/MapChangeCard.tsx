/**
 * components/athena/MapChangeCard.tsx — preview of changes Athena proposed to
 * the open mind map, with Apply / Discard. Applied through the open map editor
 * when it's showing (instant, ⌘Z to undo), otherwise saved directly.
 */
import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { MapChange } from '../../types';
import { api } from '../../services/api';
import { getActiveCanvas } from '../../features/canvas/activeCanvas';
import { prepareBranchChanges } from '../../features/canvas/canvasGraph';

type Status = 'pending' | 'applying' | 'applied' | 'discarded' | 'failed';

export const MapChangeCard: React.FC<{ changes: MapChange[]; mapId: string }> = ({ changes, mapId }) => {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>('pending');
  const [error, setError] = useState('');

  async function apply(): Promise<void> {
    const ops = changes.flatMap((c) => c.ops);
    const editor = getActiveCanvas(mapId);
    setStatus('applying');
    try {
      const revision = changes[0]?.expectedUpdatedAt;
      if (!revision || changes.some(change => change.expectedUpdatedAt !== revision)) {
        throw new Error('This proposal has no matching map revision. Ask Athena to refresh it.');
      }
      if (editor !== null) {
        await editor.commit(ops, revision);
      } else {
        const current = await api.getCanvas(mapId);
        if (!current.success) throw new Error(current.error.message);
        const r = await api.applyCanvasOps(mapId, prepareBranchChanges(current.data, ops), revision);
        if (!r.success) throw new Error(r.error.message);
        queryClient.setQueryData(['canvas', mapId], r.data);
        void queryClient.invalidateQueries({ queryKey: ['canvases'] });
      }
      setStatus('applied');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the map.');
      setStatus('failed');
    }
  }

  return (
    <div className={`note-edit-card note-edit-card--${status === 'applied' ? 'applied' : status === 'discarded' ? 'discarded' : 'pending'}`}>
      <div className="note-edit-card__head">
        <span className="note-edit-card__title">Proposed change{changes.length === 1 ? '' : 's'} to this canvas</span>
        {status === 'applied' && <span className="note-edit-card__done">Applied</span>}
        {status === 'discarded' && <span className="note-edit-card__done">Discarded</span>}
      </div>
      <ol className="note-edit-card__list">
        {changes.map((c, i) => (
          <li key={i} className="note-edit-card__item"><p className="note-edit-card__summary">{c.summary}</p></li>
        ))}
      </ol>
      {status === 'failed' && <p className="note-edit-card__failed">Couldn’t apply: {error}</p>}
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
