import { clipboard } from 'electron';
import { basename } from 'node:path';
import * as koffi from 'koffi';

interface ClipboardOwner {
  sequence: number;
  app: string | null;
  document: string | null;
}

const apps: Record<string, string> = {
  'winword.exe': 'Microsoft Word',
  'excel.exe': 'Microsoft Excel',
  'powerpnt.exe': 'Microsoft PowerPoint',
  'outlook.exe': 'Microsoft Outlook',
  'ms-teams.exe': 'Microsoft Teams',
  'chrome.exe': 'Google Chrome',
  'msedge.exe': 'Microsoft Edge',
  'firefox.exe': 'Firefox',
};

function windowsClipboard(): { owner: () => ClipboardOwner; html: () => string | null } | null {
  if (process.platform !== 'win32') return null;
  const user = koffi.load('user32.dll');
  const kernel = koffi.load('kernel32.dll');
  const sequence = user.func('uint32_t __stdcall GetClipboardSequenceNumber()');
  const owner = user.func('void * __stdcall GetClipboardOwner()');
  const processId = user.func('uint32_t __stdcall GetWindowThreadProcessId(void *window, _Out_ uint32_t *id)');
  const windowText = user.func('int __stdcall GetWindowTextW(void *window, _Out_ uint16_t *text, int length)');
  const openProcess = kernel.func('void * __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t id)');
  const imageName = kernel.func('bool __stdcall QueryFullProcessImageNameW(void *process, uint32_t flags, _Out_ uint16_t *name, _Inout_ uint32_t *size)');
  const closeHandle = kernel.func('bool __stdcall CloseHandle(void *handle)');
  const openClipboard = user.func('bool __stdcall OpenClipboard(void *window)');
  const closeClipboard = user.func('bool __stdcall CloseClipboard()');
  const registerFormat = user.func('uint32_t __stdcall RegisterClipboardFormatA(const char *name)');
  const clipboardData = user.func('void * __stdcall GetClipboardData(uint32_t format)');
  const globalLock = kernel.func('void * __stdcall GlobalLock(void *handle)');
  const globalUnlock = kernel.func('bool __stdcall GlobalUnlock(void *handle)');
  const globalSize = kernel.func('size_t __stdcall GlobalSize(void *handle)');
  const htmlFormat = Number(registerFormat('HTML Format'));

  const readOwner = (): ClipboardOwner => {
    const currentSequence = Number(sequence());
    const window = owner();
    if (window === null) return { sequence: currentSequence, app: null, document: null };
    const id = [0];
    processId(window, id);
    const processHandle = openProcess(0x1000, false, id[0]);
    if (processHandle === null) return { sequence: currentSequence, app: null, document: null };
    try {
      const path = Buffer.alloc(65536);
      const size = [32768];
      if (!imageName(processHandle, 0, path, size)) return { sequence: currentSequence, app: null, document: null };
      const app = apps[basename(path.toString('utf16le', 0, (size[0] ?? 0) * 2)).toLowerCase()] ?? null;
      let document: string | null = null;
      if (app === 'Microsoft Word') {
        const title = Buffer.alloc(4096);
        const length = Number(windowText(window, title, 2048));
        const match = title.toString('utf16le', 0, length * 2).match(/^(.+?)\s+-\s+Word$/i);
        document = match?.[1] ?? null;
      }
      return { sequence: currentSequence, app, document };
    } finally {
      closeHandle(processHandle);
    }
  };
  const html = (): string | null => {
    if (!htmlFormat || !openClipboard(null)) return null;
    try {
      const data = clipboardData(htmlFormat);
      if (data === null) return null;
      const pointer = globalLock(data);
      if (pointer === null) return null;
      try {
        const size = Math.min(Number(globalSize(data)), 65536);
        const bytes: number[] = koffi.decode(pointer, 'uint8_t', size);
        return Buffer.from(bytes).toString('utf8');
      } finally {
        globalUnlock(data);
      }
    } finally {
      closeClipboard();
    }
  };
  return { owner: readOwner, html };
}

function sourceUrl(raw: string): string | null {
  if (!/^Version:/i.test(raw)) return null;
  const header = raw.split('<', 1)[0] ?? '';
  const value = header.match(/(?:^|\r?\n)SourceURL:\s*([^\r\n]+)/i)?.[1]?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function createClipboardSourceReader(): (expected: string) => Promise<{ app: string | null; document: string | null; url: string | null } | null> {
  let native: ReturnType<typeof windowsClipboard> = null;
  let observed: ClipboardOwner | null = null;
  try {
    native = windowsClipboard();
    if (native) {
      const current = native;
      const timer = setInterval(() => {
        try {
          const value = current.owner();
          if (value.sequence !== observed?.sequence || value.app) observed = value;
        } catch (error) {
          console.error('Clipboard source monitoring failed:', error);
          clearInterval(timer);
        }
      }, 500);
      timer.unref();
    }
  } catch (error) {
    console.error('Clipboard source monitoring could not start:', error);
  }
  return async expected => {
    if (!expected) return null;
    if (!native) return null;
    const before = native.owner();
    const text = await clipboard.readText();
    if (text.replace(/\r\n/g, '\n') !== expected.replace(/\r\n/g, '\n')) return null;
    const url = sourceUrl(native.html() ?? '');
    const after = native.owner();
    if (before.sequence === 0 || before.sequence !== after.sequence) return null;
    const owner = !before.app && observed?.sequence === before.sequence ? observed : before;
    return { app: owner.app, document: owner.document, url };
  };
}
