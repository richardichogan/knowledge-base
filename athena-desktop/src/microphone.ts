import { win32 } from 'node:path';
import * as koffi from 'koffi';

export interface CaptureSession {
  active: boolean;
  /** Full path of the program that owns the session; null when Windows does not identify a single program. */
  exe: string | null;
}

/** Programs other than Athena that are recording from a microphone. A recording with no identifiable owner counts as another program. */
export function otherMicrophoneUsers(sessions: readonly CaptureSession[], ownExe: string): string[] {
  const own = ownExe.toLowerCase();
  return sessions
    .filter(session => session.active && session.exe?.toLowerCase() !== own)
    .map(session => (session.exe === null ? 'an unidentified program' : win32.basename(session.exe)));
}

function guid(value: string): Buffer {
  const hex = value.replace(/-/g, '');
  const bytes = Buffer.alloc(16);
  bytes.writeUInt32LE(parseInt(hex.slice(0, 8), 16), 0);
  bytes.writeUInt16LE(parseInt(hex.slice(8, 12), 16), 4);
  bytes.writeUInt16LE(parseInt(hex.slice(12, 16), 16), 6);
  Buffer.from(hex.slice(16), 'hex').copy(bytes, 8);
  return bytes;
}

const CLSID_MM_DEVICE_ENUMERATOR = guid('BCDE0395-E52F-467C-8E3D-C4579291692E');
const IID_MM_DEVICE_ENUMERATOR = guid('A95664D2-9614-4F35-A746-DE8DB63617E6');
const IID_AUDIO_SESSION_MANAGER2 = guid('77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F');
const IID_AUDIO_SESSION_CONTROL2 = guid('BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D');
const CLSCTX_ALL = 0x17;
const COINIT_APARTMENTTHREADED = 0x2;
const CAPTURE = 1;
const DEVICE_STATE_ACTIVE = 1;
const SESSION_STATE_ACTIVE = 1;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

/** Reads every recording session on the active microphones through the Windows audio session API. */
function windowsCaptureSessions(): () => CaptureSession[] {
  const ole = koffi.load('ole32.dll');
  const kernel = koffi.load('kernel32.dll');
  const initialize = ole.func('int __stdcall CoInitializeEx(void *reserved, uint32_t mode)');
  const uninitialize = ole.func('void __stdcall CoUninitialize()');
  const createInstance = ole.func('int __stdcall CoCreateInstance(const uint8_t *clsid, void *outer, uint32_t context, const uint8_t *iid, _Out_ void **object)');
  const openProcess = kernel.func('void * __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t id)');
  const imageName = kernel.func('bool __stdcall QueryFullProcessImageNameW(void *process, uint32_t flags, _Out_ uint16_t *name, _Inout_ uint32_t *size)');
  const closeHandle = kernel.func('bool __stdcall CloseHandle(void *handle)');
  const queryInterface = koffi.proto('int __stdcall AthenaMicQueryInterface(void *self, const uint8_t *iid, _Out_ void **object)');
  const release = koffi.proto('uint32_t __stdcall AthenaMicRelease(void *self)');
  const enumEndpoints = koffi.proto('int __stdcall AthenaMicEnumEndpoints(void *self, int flow, uint32_t mask, _Out_ void **devices)');
  const getCount = koffi.proto('int __stdcall AthenaMicGetCount(void *self, _Out_ uint32_t *count)');
  const getItem = koffi.proto('int __stdcall AthenaMicGetItem(void *self, uint32_t index, _Out_ void **object)');
  const activate = koffi.proto('int __stdcall AthenaMicActivate(void *self, const uint8_t *iid, uint32_t context, void *params, _Out_ void **object)');
  const sessionEnumerator = koffi.proto('int __stdcall AthenaMicSessionEnumerator(void *self, _Out_ void **sessions)');
  const getState = koffi.proto('int __stdcall AthenaMicGetState(void *self, _Out_ int *state)');
  const getProcessId = koffi.proto('int __stdcall AthenaMicGetProcessId(void *self, _Out_ uint32_t *id)');
  const pointerSize = koffi.sizeof('void *');

  const invoke = (object: unknown, slot: number, method: koffi.TypeObject, ...args: unknown[]): number => {
    const table: unknown = koffi.decode(object, 'void *');
    return koffi.call(koffi.decode(table, slot * pointerSize, 'void *'), method, object, ...args) as number;
  };
  const check = (result: number, step: string): void => {
    if (result < 0) throw new Error(`${step} failed (0x${(result >>> 0).toString(16)}).`);
  };
  const processPath = (id: number): string | null => {
    if (id === 0) return null;
    const handle: unknown = openProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id);
    if (handle === null) return null;
    try {
      const name = Buffer.alloc(65536);
      const size = [32768];
      if (!imageName(handle, 0, name, size)) return null;
      return name.toString('utf16le', 0, (size[0] ?? 0) * 2);
    } finally {
      closeHandle(handle);
    }
  };

  return () => {
    const initialized = initialize(null, COINIT_APARTMENTTHREADED) as number;
    const held: unknown[] = [];
    const out: unknown[] = [null];
    const take = (result: number, step: string): unknown => {
      check(result, step);
      held.push(out[0]);
      return out[0];
    };
    try {
      const enumerator = take(createInstance(CLSID_MM_DEVICE_ENUMERATOR, null, CLSCTX_ALL, IID_MM_DEVICE_ENUMERATOR, out) as number, 'Opening the audio devices');
      const devices = take(invoke(enumerator, 3, enumEndpoints, CAPTURE, DEVICE_STATE_ACTIVE, out), 'Listing the microphones');
      const deviceCount = [0];
      check(invoke(devices, 3, getCount, deviceCount), 'Counting the microphones');
      const sessions: CaptureSession[] = [];
      for (let d = 0; d < (deviceCount[0] ?? 0); d++) {
        const device = take(invoke(devices, 4, getItem, d, out), 'Reading a microphone');
        const manager = take(invoke(device, 3, activate, IID_AUDIO_SESSION_MANAGER2, CLSCTX_ALL, null, out), 'Opening the microphone sessions');
        const list = take(invoke(manager, 5, sessionEnumerator, out), 'Listing the microphone sessions');
        const sessionCount = [0];
        check(invoke(list, 3, getCount, sessionCount), 'Counting the microphone sessions');
        for (let s = 0; s < (sessionCount[0] ?? 0); s++) {
          const control = take(invoke(list, 4, getItem, s, out), 'Reading a microphone session');
          const state = [0];
          check(invoke(control, 3, getState, state), 'Reading a microphone session state');
          if (state[0] !== SESSION_STATE_ACTIVE) {
            sessions.push({ active: false, exe: null });
            continue;
          }
          const owner = take(invoke(control, 0, queryInterface, IID_AUDIO_SESSION_CONTROL2, out), 'Reading a microphone session owner');
          const id = [0];
          sessions.push({ active: true, exe: invoke(owner, 14, getProcessId, id) === 0 ? processPath(id[0] ?? 0) : null });
        }
      }
      return sessions;
    } finally {
      for (const object of held.reverse()) if (object !== null && object !== undefined) invoke(object, 2, release);
      if (initialized === 0 || initialized === 1) uninitialize();
    }
  };
}

/** Returns the programs other than Athena currently recording from a microphone; throws when Windows cannot be asked. */
export function createMicrophoneMonitor(ownExe: string): () => string[] {
  if (process.platform !== 'win32') return () => { throw new Error('Microphone use can only be checked on Windows.'); };
  let read: (() => CaptureSession[]) | null = null;
  return () => {
    read ??= windowsCaptureSessions();
    return otherMicrophoneUsers(read(), ownExe);
  };
}
