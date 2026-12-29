/**
 * Record dialog for the script Present flow (Athena Desktop): choose the camera,
 * microphone and up to three screens with their Show Runner roles, and the folder.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Folder, Renew } from '@carbon/icons-react';
import { AppDialog } from '../components/AppDialog';
import { desktopErrorMessage, type RecordingSources, type ScreenRole } from '../types/desktop';
import { desktopRecording, readUsualSources, saveUsualSources } from '../services/desktopRecording';

const ROLES: Array<{ id: ScreenRole; label: string }> = [
  { id: 'slides', label: 'Slides' }, { id: 'teleprompter', label: 'Teleprompter' }, { id: 'screen', label: 'Screen (Athena or app)' },
];
const MAX_SCREENS = 3;

interface ScreenPick { displayId: number; label: string; on: boolean; role: ScreenRole }

export function RecordingDialog({ noteId, title, onClose }: { noteId: string; title: string; onClose: () => void }): React.ReactElement {
  const recording = desktopRecording();
  const [sources, setSources] = useState<RecordingSources | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [camera, setCamera] = useState('');
  const [microphone, setMicrophone] = useState('');
  const [screens, setScreens] = useState<ScreenPick[]>([]);
  const [folder, setFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState<'folder' | 'start' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    if (recording === null) return;
    setLoading(true);
    setLoadError(null);
    try {
      const found = await recording.sources();
      const usual = readUsualSources();
      setSources(found);
      setFolder(found.folder);
      const usualCamera = usual?.camera ? found.cameras.find(c => c.deviceId === usual.camera?.deviceId) : undefined;
      setCamera(usual === null ? found.cameras[0]?.deviceId ?? '' : usualCamera?.deviceId ?? '');
      const usualMic = usual?.microphone ? found.microphones.find(m => m.deviceId === usual.microphone?.deviceId) : undefined;
      setMicrophone(usual === null ? found.microphones[0]?.deviceId ?? '' : usualMic?.deviceId ?? '');
      setScreens(found.screens.map((s, i) => {
        const saved = usual?.screens.find(u => u.displayId === s.displayId);
        const label = `${s.label} · ${s.width.toString()}×${s.height.toString()}${s.primary ? ' · main' : ''}`;
        if (usual !== null) return { displayId: s.displayId, label, on: saved !== undefined, role: saved?.role ?? 'screen' };
        return { displayId: s.displayId, label, on: i < MAX_SCREENS, role: ROLES[Math.min(i, ROLES.length - 1)]!.id };
      }));
    } catch (err) {
      setLoadError(desktopErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [recording]);

  useEffect(() => { void load(); }, [load]);

  const chosenScreens = screens.filter(s => s.on);
  const cameraDevice = sources?.cameras.find(c => c.deviceId === camera) ?? null;
  const micDevice = cameraDevice ? sources?.microphones.find(m => m.deviceId === microphone) ?? null : null;
  const nothing = !cameraDevice && chosenScreens.length === 0;

  async function chooseFolder(): Promise<void> {
    if (recording === null) return;
    setBusy('folder');
    setError(null);
    try {
      const chosen = await recording.chooseFolder();
      if (chosen !== null) setFolder(chosen);
    } catch (err) { setError(desktopErrorMessage(err)); }
    finally { setBusy(null); }
  }

  async function start(): Promise<void> {
    if (recording === null || nothing) return;
    setBusy('start');
    setError(null);
    try {
      let target = folder;
      if (target === null) {
        target = await recording.chooseFolder();
        if (target === null) { setError('Choose a folder for the recordings to start.'); return; }
        setFolder(target);
      }
      const picked = {
        camera: cameraDevice ? { deviceId: cameraDevice.deviceId, label: cameraDevice.label } : null,
        microphone: micDevice ? { deviceId: micDevice.deviceId, label: micDevice.label } : null,
        screens: chosenScreens.map(s => ({ displayId: s.displayId, label: s.label, role: s.role })),
      };
      await recording.start({ noteId, title, camera: picked.camera, microphone: picked.microphone, screens: picked.screens.map(s => ({ displayId: s.displayId, role: s.role })) });
      saveUsualSources(picked);
      onClose();
    } catch (err) {
      setError(desktopErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  return <AppDialog title="Record" label={title} onClose={onClose} className="kh-recording" actions={<>
    <button type="button" className="kh-dialog__button" onClick={onClose}>Cancel</button>
    <button type="button" className="kh-dialog__button kh-dialog__button--primary" data-dialog-autofocus
      disabled={loading || loadError !== null || nothing || busy !== null} aria-busy={busy === 'start'} onClick={() => { void start(); }}>
      {busy === 'start' ? 'Starting…' : 'Start recording'}
    </button>
  </>}>
    <p className="kh-dialog__intro">Each source is saved as its own file in a new folder, with a timing manifest for Show Runner. The microphone is recorded with the camera.</p>
    {loading && <p className="kh-recording__status" role="status">Finding cameras, microphones and screens…</p>}
    {loadError !== null && <div className="kh-recording__load-error" role="alert">
      <p>{loadError}</p>
      <button type="button" className="kh-dialog__button" onClick={() => { void load(); }}><Renew size={16} aria-hidden="true" />Try again</button>
    </div>}
    {!loading && loadError === null && sources !== null && <>
      <div className="kh-dialog__row">
        <div className="kh-dialog__field">
          <label htmlFor="kh-recording-camera">Camera</label>
          <select id="kh-recording-camera" value={camera} onChange={e => { setCamera(e.target.value); }}>
            <option value="">No camera</option>
            {sources.cameras.map(c => <option key={c.deviceId} value={c.deviceId}>{c.label}</option>)}
          </select>
        </div>
        <div className="kh-dialog__field">
          <label htmlFor="kh-recording-mic">Microphone</label>
          <select id="kh-recording-mic" value={microphone} disabled={!cameraDevice} onChange={e => { setMicrophone(e.target.value); }}>
            <option value="">No microphone</option>
            {sources.microphones.map(m => <option key={m.deviceId} value={m.deviceId}>{m.label}</option>)}
          </select>
        </div>
      </div>
      <fieldset className="kh-recording__screens">
        <legend>Screens <span>(up to three)</span></legend>
        {screens.length === 0 && <p className="kh-recording__status">No screens were found.</p>}
        {screens.map(s => {
          const blocked = !s.on && chosenScreens.length >= MAX_SCREENS;
          return <div key={s.displayId} className={`kh-recording__screen${s.on ? ' kh-recording__screen--on' : ''}`}>
            <label className="kh-recording__check">
              <input type="checkbox" checked={s.on} disabled={blocked}
                onChange={e => { const on = e.target.checked; setScreens(list => list.map(item => item.displayId === s.displayId ? { ...item, on } : item)); }} />
              <span>{s.label}</span>
            </label>
            <select aria-label={`Role for ${s.label}`} value={s.role} disabled={!s.on}
              onChange={e => { const role = e.target.value as ScreenRole; setScreens(list => list.map(item => item.displayId === s.displayId ? { ...item, role } : item)); }}>
              {ROLES.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </div>;
        })}
      </fieldset>
      <div className="kh-dialog__field">
        <span className="kh-dialog__field-label">Save to</span>
        <div className="kh-recording__folder">
          <code title={folder ?? undefined}>{folder ?? 'No folder chosen yet'}</code>
          <button type="button" className="kh-dialog__button" disabled={busy !== null} onClick={() => { void chooseFolder(); }}>
            <Folder size={16} aria-hidden="true" />{folder === null ? 'Choose' : 'Change'}
          </button>
        </div>
      </div>
      {nothing && <p className="kh-recording__hint">Choose a camera or at least one screen.</p>}
    </>}
    {error !== null && <p className="kh-dialog__error" role="alert">{error}</p>}
  </AppDialog>;
}
