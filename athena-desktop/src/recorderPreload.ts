/** Bridge for the hidden recorder window (assets/recorder.html). */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

contextBridge.exposeInMainWorld('athenaRecorder', {
  onCommand: (listener: (command: Record<string, unknown>) => Promise<unknown>) => {
    ipcRenderer.on('recorder:command', (_event: IpcRendererEvent, command: Record<string, unknown>) => {
      Promise.resolve().then(() => listener(command)).then(
        result => { ipcRenderer.send('recorder:reply', { id: command['id'], result }); },
        (error: unknown) => { ipcRenderer.send('recorder:reply', { id: command['id'], error: error instanceof Error ? error.message : String(error) }); },
      );
    });
    ipcRenderer.send('recorder:ready');
  },
  chunk: (trackId: string, data: ArrayBuffer) => { ipcRenderer.send('recorder:chunk', trackId, new Uint8Array(data)); },
  event: (value: Record<string, unknown>) => { ipcRenderer.send('recorder:event', value); },
});
