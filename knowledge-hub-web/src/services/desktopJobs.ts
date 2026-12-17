import { api } from './api';
import { getDesktop, type DesktopFileInfo } from '../types/desktop';
import type { JobRun } from '../types/jobs';

interface DesktopAssignment { managedImport: boolean; work: { run: JobRun; lease: string } | null }
const TRANSCRIPT_NAME = /^Transcript-\d{4}-\d{2}-\d{2}-\d{4}-.+\.md$/i;
const TRANSCRIPTS_PER_RUN = 5;
// The server accepts 1 MB request bodies; the rest of a large backlog follows on the next scheduled run.
const TRANSCRIPT_BATCH_CHARS = 400_000;
export async function syncDesktopJobs(files: DesktopFileInfo[], onCompleted?: () => void): Promise<boolean> {
  const desktop = getDesktop();
  if (!desktop) return false;
  const device = await desktop.device();
  const folders = await desktop.listFolders();
  const assignment = await api.jobs<DesktopAssignment>('/desktop/claim', 'POST', { ...device, folders });
  if (!assignment.work) return assignment.managedImport;
  const { run, lease } = assignment.work;
  const finish = (result: Record<string, unknown>): Promise<unknown> =>
    api.jobs(`/desktop/${run.id}/result`, 'POST', { deviceId: device.deviceId, lease, ...result }, 240_000);
  let result: Record<string, unknown>;
  try {
    const d = run.definition;
    if (typeof desktop.readText !== 'function' || (d.kind !== 'm365-import' && d.kind !== 'meeting-transcripts' && typeof desktop.writeText !== 'function')) throw new Error('Update Athena Desktop to use scheduled file jobs.');
    const root = d.kind === 'm365-import' || d.kind === 'meeting-transcripts' ? d.inputFolder : d.outputFolder;
    if (!folders.some(f => f.path === root)) throw new Error('This job folder is no longer authorised on this device. Update the job or grant access through Library.');
    const separator = root.includes('\\') ? '\\' : '/';
    const join = (name: string): string => `${root.replace(/[\\/]$/, '')}${separator}${name}`;
    if (d.kind === 'meeting-transcripts') {
      const normal = (path: string): string => path.replace(/\\/g, '/').toLowerCase();
      const parent = normal(root).replace(/\/$/, '');
      const known = new Set((await api.jobs<{ filenames: string[] }>('/desktop/transcripts/known', 'POST', { deviceId: device.deviceId })).filenames.map(n => n.toLowerCase()));
      const fresh = files
        .map(f => ({ file: f, name: f.path.replace(/\\/g, '/').split('/').pop() ?? '' }))
        .filter(({ file, name }) => normal(file.path) === `${parent}/${name.toLowerCase()}` && TRANSCRIPT_NAME.test(name) && !known.has(name.toLowerCase()))
        .sort((a, b) => a.file.modifiedAt.localeCompare(b.file.modifiedAt));
      const transcripts: Array<{ filename: string; text: string; modifiedAt: string }> = [];
      let budget = TRANSCRIPT_BATCH_CHARS;
      for (const { file, name } of fresh) {
        if (transcripts.length >= TRANSCRIPTS_PER_RUN) break;
        const text = await desktop.readText(file.path);
        if (text === null || !text.trim()) continue;
        if (transcripts.length > 0 && text.length > budget) break;
        budget -= text.length;
        transcripts.push({ filename: name, text, modifiedAt: file.modifiedAt });
      }
      result = { transcripts };
    } else if (d.kind === 'm365-import') {
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone: d.schedule.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(run.scheduledAt));
      const part = (name: string): string => parts.find(p => p.type === name)!.value;
      const filename = `Daily-Briefing-${part('year')}-${part('month')}-${part('day')}.md`;
      const normal = (path: string): string => path.replace(/\\/g, '/').toLowerCase();
      const file = files.find(f => normal(f.path) === normal(join(filename)));
      const content = file ? await desktop.readText(file.path) : null;
      result = content === null || !file ? { waiting: true } : { filename, text: content, modifiedAt: file.modifiedAt };
    } else {
      const markdown = run.artifacts.markdown;
      if (typeof markdown !== 'string') throw new Error('The job has no generated Markdown output.');
      const path = join(`athena-${run.id}.md`);
      const existing = await desktop.readText(path);
      if (existing !== null && existing !== markdown) throw new Error('The run output file already exists with different content. Athena will not overwrite it.');
      if (existing === null) await desktop.writeText(path, markdown);
      result = { path };
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Desktop job failed';
    await finish({ error: message });
    throw error;
  }
  await finish(result);
  if (result.waiting !== true) onCompleted?.();
  return assignment.managedImport;
}
