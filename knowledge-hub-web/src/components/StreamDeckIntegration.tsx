import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { desktopErrorMessage, getDesktop } from '../types/desktop';
import { DataNotice } from './DataNotice';

export function StreamDeckIntegration(): React.JSX.Element {
  const desktop = getDesktop()?.presentation;
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const pairing = useQuery({
    queryKey: ['stream-deck-status'], enabled: !!desktop,
    queryFn: async () => {
      if (!desktop) throw new Error('Stream Deck requires Athena Desktop.');
      return desktop.pairingStatus();
    },
  });
  async function act(run: () => Promise<unknown>, message: string): Promise<void> {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      await run();
      setNotice(message);
    } catch (err) { setError(desktopErrorMessage(err)); }
    finally {
      setBusy(false);
      // A failed step may still have applied (paired but not copied), so always show the current state.
      void qc.invalidateQueries({ queryKey: ['stream-deck-status'] });
    }
  }
  if (!desktop) return <p className="kh-integrations__description">
    Stream Deck runs through Athena Desktop's local bridge. Open Integrations in Athena Desktop to enable, copy or replace the pairing key.
    This browser cannot inspect a desktop connection.
  </p>;
  return <section className="kh-integrations__setup" aria-label="Stream Deck setup">
    <p>{pairing.data?.enabled ? 'Local connection enabled. Pair the Athena plugin using your key.'
      : 'Enable the local connection, then paste the copied key into the Athena plugin in Stream Deck.'}</p>
    <p>Plugin connection and last usage are not recorded. An enabled bridge does not confirm that a Stream Deck is connected.</p>
    {pairing.isPending && <p role="status">Loading local connection...</p>}
    {pairing.isError && <DataNotice title="Stream Deck status is unavailable" error={pairing.error} />}
    {(error || pairing.data?.error) && <p className="kh-integrations__error" role="alert">{error ?? pairing.data?.error}</p>}
    <div className="kh-integrations__actions">
      <button type="button" className="connection-tokens__button" disabled={busy || !pairing.data}
        onClick={() => { void act(() => desktop.pair(), 'New pairing key copied. Paste it into the Athena plugin; previous keys are revoked.'); }}>
        {pairing.data?.enabled ? 'Replace pairing key' : 'Enable & copy pairing key'}
      </button>
      {pairing.data?.enabled && <>
        <button type="button" className="connection-tokens__button" disabled={busy}
          onClick={() => { void act(() => desktop.copyKey(), 'Pairing key copied.'); }}>Copy key</button>
        <button type="button" className="connection-tokens__button" disabled={busy}
          onClick={() => { void act(() => desktop.revoke(), 'Stream Deck connection disabled.'); }}>Disable</button>
      </>}
    </div>
    {notice && <p role="status">{notice}</p>}
    <p>Athena Desktop must be running. Press Speak to Athena once to record; press it again to transcribe and send your message, including any existing draft.</p>
  </section>;
}
