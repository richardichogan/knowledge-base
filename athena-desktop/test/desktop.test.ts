import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { FolderRegistry, folderContaining, guardPath, localKey, type LocalFolder } from '../src/folders';
import { readText, writeText } from '../src/fileAccess';
import { otherMicrophoneUsers } from '../src/microphone';
import { appLinkPath, chatLinkPath, classifyUrl, isAthenaFrame, launchMode } from '../src/navigation';
import { Scanner } from '../src/scanner';
import { finalStatus, markInterrupted, newManifest, parseRecordingRequest, sessionFolderName, trackFileName, withOffsets, type ManifestTrack } from '../src/recordingPlan';

const ORIGIN = 'https://athena.example.com';

describe('navigation', () => {
  it('opens the floating chat only when an old chat shortcut is used', () => {
    assert.equal(launchMode(['Athena.exe']), 'workspace');
    assert.equal(launchMode(['Athena.exe', '--chat']), 'chat');
    assert.equal(launchMode(['electron.exe', '.', '--chat']), 'chat');
    assert.equal(launchMode(['Athena.exe', '--chatty']), 'workspace');
  });

  it('sends Athena chat links to the floating chat in the main window', () => {
    const origin = 'https://athena.example.com';
    assert.equal(chatLinkPath(`${origin}/chat?session=abc&output=o1`, origin), '/chat?session=abc&output=o1');
    assert.equal(chatLinkPath(`${origin}/chat`, origin), '/chat');
    assert.equal(chatLinkPath(`${origin}/plan`, origin), null);
    assert.equal(chatLinkPath(`${origin}/chat/other`, origin), null);
    assert.equal(chatLinkPath('https://evil.example.com/chat?session=abc', origin), null);
    assert.equal(chatLinkPath('not a url', origin), null);
  });

  it('sends Athena page links to the main app window', () => {
    assert.equal(appLinkPath(`${ORIGIN}/think?noteId=n1`, ORIGIN), '/think?noteId=n1');
    assert.equal(appLinkPath(`${ORIGIN}/`, ORIGIN), '/');
    assert.equal(appLinkPath(`${ORIGIN}/people?personId=p1`, ORIGIN), '/people?personId=p1');
    assert.equal(appLinkPath(`${ORIGIN}/think/notes/n1/popout`, ORIGIN), null);
    assert.equal(appLinkPath(`${ORIGIN}/integrations/mural/callback?code=x`, ORIGIN), null);
    assert.equal(appLinkPath(`${ORIGIN}/chat?session=a`, ORIGIN), null);
    assert.equal(appLinkPath(`${ORIGIN}/present/deck`, ORIGIN), null);
    assert.equal(appLinkPath('https://evil.example.com/think', ORIGIN), null);
  });
  it('keeps Athena pages in the app and sends other sites to the browser', () => {
    assert.equal(classifyUrl('https://athena.example.com/chat?x=1', ORIGIN), 'athena');
    assert.equal(classifyUrl('https://login.microsoftonline.com/common/oauth2', ORIGIN), 'sign-in');
    assert.equal(classifyUrl('about:blank', ORIGIN), 'blank');
    assert.equal(classifyUrl('https://example.org', ORIGIN), 'external');
    assert.equal(classifyUrl('https://athena.example.com.evil.net/', ORIGIN), 'external');
    assert.equal(classifyUrl('http://login.microsoftonline.com/', ORIGIN), 'external');
    assert.equal(classifyUrl('file:///C:/Windows/win.ini', ORIGIN), 'deny');
    assert.equal(classifyUrl('javascript:alert(1)', ORIGIN), 'deny');
  });

  it('only trusts frames from the Athena origin', () => {
    assert.equal(isAthenaFrame('https://athena.example.com/library', ORIGIN), true);
    assert.equal(isAthenaFrame('https://login.microsoftonline.com/', ORIGIN), false);
    assert.equal(isAthenaFrame(undefined, ORIGIN), false);
    assert.equal(isAthenaFrame('not a url', ORIGIN), false);
  });

  it('keeps Microsoft security registration in the sign-in window without granting file access', () => {
    const registration = 'https://mysignins.microsoft.com/api/post/registerSsprMethods?returl=fixture';
    assert.equal(classifyUrl(registration, ORIGIN), 'sign-in');
    assert.equal(isAthenaFrame(registration, ORIGIN), false);
    assert.equal(classifyUrl('http://mysignins.microsoft.com/', ORIGIN), 'external');
    assert.equal(classifyUrl('https://mysignins.microsoft.com.evil.example/', ORIGIN), 'external');
  });
});

describe('folders', () => {
  let root: string;
  let allowed: string;
  let outside: string;
  let folders: LocalFolder[];

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'athena-desktop-'));
    allowed = join(root, 'Allowed');
    outside = join(root, 'Outside');
    await mkdir(join(allowed, 'sub'), { recursive: true });
    await mkdir(outside);
    await writeFile(join(allowed, 'notes.md'), '# Notes');
    await writeFile(join(outside, 'secret.md'), 'secret');
    folders = [{ id: 'f1', name: 'Allowed', path: allowed }];
  });
  after(async () => { await rm(root, { recursive: true, force: true }); });

  it('rejects paths outside the folders, including .. tricks and the folder itself', async () => {
    assert.equal(folderContaining(join(allowed, 'notes.md'), folders)?.id, 'f1');
    assert.equal(folderContaining(join(allowed, '..', 'Outside', 'secret.md'), folders), null);
    assert.equal(folderContaining(allowed, folders), null);
    assert.equal(folderContaining('notes.md', folders), null);
    assert.equal(folderContaining(allowed + 'Sibling\\a.md', folders), null);
    await assert.rejects(guardPath(join(outside, 'secret.md'), folders), /does not have access/);
  });

  it('matches paths case-insensitively on Windows', { skip: process.platform !== 'win32' }, () => {
    assert.equal(folderContaining(join(allowed.toUpperCase(), 'NOTES.MD'), folders)?.id, 'f1');
  });

  it('blocks junctions that point outside the folder, for existing and new files', async (t) => {
    const link = join(allowed, 'escape');
    try {
      await symlink(outside, link, 'junction');
    } catch {
      t.skip('junctions not available');
      return;
    }
    await assert.rejects(guardPath(join(link, 'secret.md'), folders), /links outside/);
    await assert.rejects(guardPath(join(link, 'new', 'file.md'), folders), /links outside/);
    await assert.rejects(writeText(join(link, 'new.md'), 'x', folders), /links outside/);
  });

  it('reads and writes text inside the folder only', async () => {
    assert.equal(await readText(join(allowed, 'notes.md'), folders), '# Notes');
    assert.equal(await readText(join(allowed, 'missing.md'), folders), null);
    await writeText(join(allowed, 'sub', 'deeper', 'plan.md'), 'plan', folders);
    assert.equal(await readFile(join(allowed, 'sub', 'deeper', 'plan.md'), 'utf8'), 'plan');
    await assert.rejects(writeText(join(allowed, 'report.docx'), 'x', folders), /only write text files/);
    await assert.rejects(writeText(join(outside, 'x.md'), 'x', folders), /does not have access/);
  });

  it('gives each file a stable key that ignores case', () => {
    const a = localKey('dev', 'C:\\Docs\\Plan.md');
    assert.equal(a, localKey('dev', 'c:\\docs\\plan.md'));
    assert.notEqual(a, localKey('other', 'C:\\Docs\\Plan.md'));
    assert.match(a, /^dev:[0-9a-f]{64}$/);
  });

  it('remembers folders, keeps the device id, and refuses overlaps', async () => {
    const file = join(root, 'folders.json');
    const reg = new FolderRegistry(file);
    const { deviceId } = await reg.load();
    const added = await reg.add(allowed);
    assert.equal((await reg.add(allowed)).id, added.id);
    await assert.rejects(reg.add(join(allowed, 'sub')), /overlaps/);
    const again = new FolderRegistry(file);
    assert.equal((await again.load()).deviceId, deviceId);
    assert.deepEqual((await again.folders()).map((f) => f.path), [allowed]);
    assert.equal((await again.remove(added.id))?.id, added.id);
    assert.deepEqual(await again.folders(), []);
  });

  it('scans supported files, skips lock files and hidden folders, and hashes content', async () => {
    await mkdir(join(allowed, '.git'), { recursive: true });
    await writeFile(join(allowed, '.git', 'hidden.md'), 'x');
    await writeFile(join(allowed, '~$notes.docx'), 'lock');
    await writeFile(join(allowed, 'image.png'), 'png');
    const scanner = new Scanner();
    const first = await scanner.scan('dev', folders);
    const names = first.files.map((f) => f.path.slice(allowed.length + 1)).sort();
    assert.ok(names.includes('notes.md'));
    assert.ok(!names.some((n) => n.includes('.git') || n.includes('~$') || n.endsWith('.png')));
    const notes = first.files.find((f) => f.path.endsWith('notes.md'));
    assert.match(notes?.hash ?? '', /^[0-9a-f]{64}$/);
    await writeFile(join(allowed, 'notes.md'), '# Notes changed');
    const second = await scanner.scan('dev', folders);
    assert.notEqual(second.files.find((f) => f.path.endsWith('notes.md'))?.hash, notes?.hash);
  });
});

describe('microphone', () => {
  it('reports other programs recording, but not Athena itself or idle sessions', () => {
    const own = 'C:\\Users\\R\\AppData\\Local\\Programs\\Athena\\Athena.exe';
    assert.deepEqual(otherMicrophoneUsers([
      { active: true, exe: 'c:\\users\\r\\appdata\\local\\programs\\athena\\athena.exe' },
      { active: false, exe: null },
    ], own), []);
    assert.deepEqual(otherMicrophoneUsers([
      { active: true, exe: 'C:\\Program Files\\WindowsApps\\MSTeams_x64\\ms-teams.exe' },
      { active: true, exe: null },
    ], own), ['ms-teams.exe', 'an unidentified program']);
  });
});

describe('recording plan', () => {
  const request = { noteId: 'n1', title: 'Demo', camera: { deviceId: 'cam', label: 'Cam' }, microphone: null, screens: [] };
  const track = (id: string, kind: 'camera' | 'screen', startedAt: number | null, extra: Partial<ManifestTrack> = {}): ManifestTrack => ({
    id, file: `${id}.mp4`, kind, role: kind === 'camera' ? 'camera' : 'slides', label: id, mimeType: 'video/mp4',
    startedAt, firstChunkAt: null, stoppedAt: null, bytes: 10, offsetMs: null, endedEarly: null, ...extra,
  });

  it('names the folder after the script without unsafe characters', () => {
    assert.equal(sessionFolderName('Q3: "Launch" / demo?.', new Date(2026, 0, 2, 3, 4, 5)), 'Q3 Launch demo 2026-01-02 03.04.05');
    assert.equal(sessionFolderName('  ', new Date(2026, 0, 2, 3, 4, 5)), 'Recording 2026-01-02 03.04.05');
  });

  it('names files by role only, numbering repeated roles', () => {
    assert.equal(trackFileName('slides', 'mp4', new Set()), 'slides.mp4');
    assert.equal(trackFileName('slides', 'mp4', new Set(['slides.mp4'])), 'slides-2.mp4');
  });

  it('rejects unknown screens, a microphone without a camera and more than three screens', () => {
    assert.throws(() => parseRecordingRequest({ screens: [{ displayId: 9, role: 'slides' }] }, [1]), /no longer connected/);
    assert.throws(() => parseRecordingRequest({ microphone: { deviceId: 'm', label: 'Mic' }, screens: [{ displayId: 1, role: 'slides' }] }, [1]), /Choose a camera too/);
    assert.throws(() => parseRecordingRequest({ screens: [1, 2, 3, 4].map(displayId => ({ displayId, role: 'screen' })) }, [1, 2, 3, 4]), /up to 3/);
    assert.throws(() => parseRecordingRequest({}, [1]), /camera or at least one screen/);
    assert.deepEqual(parseRecordingRequest({ title: 'T', screens: [{ displayId: 2, role: 'teleprompter' }] }, [1, 2]).screens, [{ displayId: 2, role: 'teleprompter' }]);
    assert.deepEqual(parseRecordingRequest({ screens: [{ windowId: 'window:42:0', role: 'screen' }, { displayId: 1, role: 'slides' }] }, [1], ['window:42:0']).screens,
      [{ windowId: 'window:42:0', role: 'screen' }, { displayId: 1, role: 'slides' }]);
    assert.throws(() => parseRecordingRequest({ screens: [{ windowId: 'window:7:0', role: 'screen' }] }, [1], ['window:42:0']), /window has closed/);
  });

  it('times every track against the camera', () => {
    const manifest = { ...newManifest(request, new Date()), tracks: [track('screen-1', 'screen', 1_000), track('camera', 'camera', 1_250), track('screen-2', 'screen', null)] };
    const timed = withOffsets(manifest);
    assert.equal(timed.referenceTrack, 'camera');
    assert.deepEqual(timed.tracks.map(t => t.offsetMs), [-250, 0, null]);
    assert.equal(timed.startedAt, 1_000);
  });

  it('marks a recording partial when a track ended early, and interrupted when the app never finished it', () => {
    const base = newManifest(request, new Date());
    assert.equal(finalStatus({ ...base, tracks: [track('camera', 'camera', 1)] }, null), 'complete');
    assert.equal(finalStatus({ ...base, tracks: [track('camera', 'camera', 1, { endedEarly: 'unplugged' })] }, null), 'partial');
    assert.equal(finalStatus({ ...base, tracks: [track('camera', 'camera', 1)] }, 'Disk space ran low'), 'partial');
    assert.equal(markInterrupted({ ...base, tracks: [track('camera', 'camera', 1)] }).status, 'interrupted');
    assert.equal(markInterrupted({ ...base, status: 'complete' }).status, 'complete');
  });
});