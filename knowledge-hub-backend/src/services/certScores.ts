/**
 * services/certScores.ts — practice exam score history.
 */
import type { Pool } from 'pg';

type Db = Pick<Pool, 'query'>;

export type CertScoreRow = Record<string, unknown>;

export interface NewCertScore { certCode: string; score: number; taskId: string | undefined; notes: string | undefined }

export async function recordCertScore(db: Db, s: NewCertScore): Promise<CertScoreRow> {
  const result = await db.query<CertScoreRow>(
    `INSERT INTO cert_practice_scores (cert_code, score, task_id, notes)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
    [s.certCode, s.score, s.taskId ?? null, s.notes ?? null],
  );
  return result.rows[0] ?? {};
}

export async function listCertScores(db: Db, certCode: string): Promise<CertScoreRow[]> {
  const result = await db.query<CertScoreRow>(
    `SELECT * FROM cert_practice_scores
         WHERE cert_code = $1
         ORDER BY taken_at DESC`,
    [certCode],
  );
  return result.rows;
}
