import type { Pool } from 'pg';
import { submitDailyInsightsImport } from '../services/dailyInsightsImport.js';
import { knownTranscripts, submitMeetingTranscripts } from '../services/meetingTranscripts.js';
import { ConflictError, ValidationError } from '../types/errors.js';
import { object, text, JOB_LIMITS, type JobRun, type RunStatus } from './contracts.js';
import { localClock } from './schedule.js';
import { audit, getJob, getRun, leaseRun, persistRun, releaseRun } from './store.js';

export async function listDevices(db: Pool): Promise<Record<string, unknown>[]> {
  return (await db.query<Record<string, unknown>>('SELECT id,name,folders,seen_at AS "seenAt" FROM managed_job_devices ORDER BY name')).rows;
}

/** Registers or refreshes a desktop, then leases at most one run waiting for that device. */
export async function claimDeviceWork(db: Pool, deviceId: string, name: string, folders: Array<{ id: string; path: string; name: string }>):
Promise<{ managedImport: boolean; work: { run: JobRun; lease: string } | null }> {
  await db.query(`INSERT INTO managed_job_devices(id,name,folders) VALUES($1,$2,$3)
    ON CONFLICT(id) DO UPDATE SET name=$2,folders=$3,seen_at=NOW()`, [deviceId, name, JSON.stringify(folders)]);
  const managed = await db.query<{ managed_import: boolean }>('SELECT managed_import FROM managed_job_devices WHERE id=$1', [deviceId]);
  const claimed = await leaseRun(db, deviceId);
  return { managedImport: managed.rows[0]?.managed_import === true, work: claimed };
}

export async function knownDeviceTranscripts(db: Pool, deviceId: string): Promise<{ filenames: string[] }> {
  const device = await db.query('SELECT 1 FROM managed_job_devices WHERE id=$1', [deviceId]);
  if (!device.rows.length) throw new ValidationError('Register this desktop first.');
  return { filenames: await knownTranscripts(db) };
}

/** Applies a desktop's result to the run it leased; the lease is always released afterwards. */
export async function submitDeviceResult(db: Pool, id: string, lease: string, deviceId: string, b: Record<string, unknown>): Promise<{ status: RunStatus }> {
  const check = await db.query(`UPDATE managed_job_runs SET status='running' WHERE id=$1 AND lease=$2 AND lease_until>NOW()
    AND definition->>'deviceId'=$3 AND status IN ('waiting-file','waiting-device') RETURNING id`, [id, lease, deviceId]);
  if (!check.rows.length) throw new ConflictError('Device lease expired.', 'JOB_CONFLICT');
  const run = await getRun(db, id);
  const job = await getJob(db, run.jobId);
  if (!job.enabled || job.revision !== run.revision || new Date(run.deadline).getTime() <= Date.now()) {
    run.status = 'rejected';
    run.artifacts.error = 'The desktop result arrived after the job changed, paused or expired. Review any local file output before running again.';
    await persistRun(db, run, lease);
    await audit(db, run.jobId, id, `device:${deviceId}`, 'desktop-result-rejected', { reason: run.artifacts.error });
    await releaseRun(db, id, lease);
    throw new ConflictError('Job paused, changed or its occurrence expired.', 'JOB_CONFLICT');
  }
  try {
    if (b.error) {
      run.status = 'failed'; run.artifacts.error = text(b.error, 'device error', JOB_LIMITS.deviceError);
    } else if (b.waiting === true) {
      run.status = run.definition.kind === 'm365-import' || run.definition.kind === 'meeting-transcripts' ? 'waiting-file' : 'waiting-device';
    } else if (run.definition.kind === 'meeting-transcripts') {
      const items = Array.isArray(b.transcripts) ? b.transcripts : null;
      if (!items || items.length > JOB_LIMITS.transcriptsPerRun) throw new ValidationError(`Send up to ${JOB_LIMITS.transcriptsPerRun} transcripts per run.`);
      const files = items.map(item => {
        const t = object(item);
        const modifiedAt = text(t.modifiedAt, 'file modified time');
        if (!Number.isFinite(Date.parse(modifiedAt))) throw new ValidationError('Invalid file timestamp.');
        if (typeof t.text !== 'string') throw new ValidationError('Provide the transcript text.');
        const filename = text(t.filename, 'transcript filename');
        return { filename, text: t.text, sourcePath: `${run.definition.inputFolder}/${filename}`, sourceModifiedAt: modifiedAt };
      });
      run.artifacts.capture = { received: files.length, transcripts: await submitMeetingTranscripts(db, files) };
      run.status = 'succeeded';
    } else if (run.definition.kind === 'm365-import') {
      const expected = `Daily-Briefing-${localClock(new Date(run.scheduledAt), run.definition.schedule.timezone).day}.md`;
      const filename = text(b.filename, 'report filename');
      if (filename.toLowerCase() !== expected.toLowerCase()) throw new ValidationError('The report does not match this scheduled occurrence.');
      if (typeof b.text !== 'string' || !b.text.trim() || b.text.length > JOB_LIMITS.report) throw new ValidationError('Provide the Markdown report, up to 250,000 characters.');
      const report = b.text;
      const modifiedAt = text(b.modifiedAt, 'file modified time');
      if (!Number.isFinite(Date.parse(modifiedAt))) throw new ValidationError('Invalid file timestamp.');
      const result = await submitDailyInsightsImport(db, {
        filename, report, sourcePath: `${run.definition.inputFolder}/${filename}`, sourceModifiedAt: modifiedAt,
      });
      run.artifacts.capture = result; run.status = 'succeeded';
    } else {
      const path = text(b.path, 'output file');
      const normal = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
      if (normal(path) !== normal(`${run.definition.outputFolder}/athena-${run.id}.md`)) throw new ValidationError('Unexpected output path.');
      run.artifacts.file = { path, deviceId }; run.status = 'succeeded';
    }
    await persistRun(db, run, lease);
    if (b.waiting !== true) await audit(db, run.jobId, id, `device:${deviceId}`, run.status, { result: run.artifacts.capture ?? run.artifacts.file ?? run.artifacts.error });
    return { status: run.status };
  } catch (error) {
    run.status = 'failed';
    run.artifacts.error = error instanceof Error ? error.message : 'Desktop processing failed.';
    await persistRun(db, run, lease);
    await audit(db, run.jobId, id, `device:${deviceId}`, 'failed', { error: run.artifacts.error });
    throw error;
  } finally { await releaseRun(db, id, lease); }
}
