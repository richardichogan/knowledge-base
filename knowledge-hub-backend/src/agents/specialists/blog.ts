import type { Pool, PoolClient } from 'pg';
import { getFoundryClient } from '../../ai/foundryClient.js';
import type { BlogDraft, BlogVoiceSample, BlogSource } from '../../ai/blogDraft.js';
import { researchBlogEvidence } from '../../ai/blogResearch.js';
import { hasDraftableSource, NO_SOURCE_TEXT_MESSAGE } from '../../ai/sourceReader.js';
import { buildBlogAuthorContext } from '../../ai/blogAuthorContext.js';
import { hasArticleContent, paragraphReviewCoverage, repairBlogDraft, type BlogVerification } from '../../ai/blogEditorial.js';
import { setAiWorkflowOutcome, setAiWorkflowStage } from '../../ai/aiWorkflow.js';
import { getTheme } from '../../services/sparkGraduation.js';
import { BLOG_SPECIALIST, evaluateBlogRecheck, jobData, loadBlogRecheckCheckpoint, reviewedDraftSignature, verifiedPost } from '../../services/blogJobs.js';
import { parseBlogReviewBody } from '../../services/blogPublisher.js';
import { NotFoundError, ValidationError } from '../../types/errors.js';
import { registerSpecialist } from '../registry.js';
import { currentAgentAttempt } from '../attempt.js';
import { expandBlogExclusions } from '../../services/knowledge/blogExclusions.js';
import { failureReason } from '../../utils/failureReason.js';

const SUBJECT = /^(discover|spark-theme):([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;
type SourceKind = 'discover' | 'spark-theme';
interface StageResult { stage: string; result: unknown; at: string }
interface BlogCheckpoint {
  draft?: BlogDraft;
  evidence?: string;
  originalDraft?: BlogDraft;
  stages?: StageResult[];
  remediationUsed?: boolean;
  voiceSamples?: BlogVoiceSample[];
  reviewBaseDraft?: BlogDraft;
  sourceExclusionIds?: string[];
}
class StaleBlogWorkerError extends Error {}

const STAGE_PROGRESS: Record<string, string> = {
  factReviewStarted: 'Reviewing facts',
  styleReviewStarted: 'Reviewing style',
  consolidation: 'Consolidating editorial findings',
  draftGeneration: 'Assembling the complete draft',
  validation: 'Validating the draft',
  remediationStarted: 'Correcting individual passages',
  postRemediationfactReviewStarted: 'Rechecking facts',
  postRemediationstyleReviewStarted: 'Rechecking style',
  recheckfactReviewStarted: 'Rechecking facts',
  recheckstyleReviewStarted: 'Rechecking style',
  finalValidation: 'Completing validation',
  editorialReviewStarted: 'Reviewing the argument and practical value',
};

function subject(value: string): { kind: SourceKind; id: string } {
  const idGroup = 2;
  const match = SUBJECT.exec(value);
  if (!match) throw new ValidationError('Use discover:<ID> or spark-theme:<ID> for the blog source.');
  return { kind: match[1]!.toLowerCase() as SourceKind, id: match[idGroup]!.toLowerCase() };
}

async function discoverSource(db: Pool, id: string): Promise<BlogSource> {
  const { rows } = await db.query<BlogSource>(
    `SELECT title, body, source, url, metadata->>'originalPublishedAt' AS "publishedAt",
      metadata->'publicationDateKnown' = 'true'::jsonb AS "publicationDateKnown"
      FROM content_items WHERE id = $1 AND source IN ('email', 'discovered-article')`, [id]);
  if (!rows[0]) throw new NotFoundError('Discover item');
  if (!hasDraftableSource(rows[0])) throw new ValidationError(NO_SOURCE_TEXT_MESSAGE);
  return rows[0];
}

registerSpecialist({
  id: BLOG_SPECIALIST,
  name: 'Blog writer',
  description: 'Drafts a Quick take or Article from a Discover item or Spark theme. Ask which format first. Use subjectId discover:<ID> or spark-theme:<ID>, and length short or long.',
  subjectType: 'blog-source',
  resolveSubject: async (db, value) => {
    const source = subject(value);
    if (source.kind === 'discover') {
      const item = await discoverSource(db, source.id);
      return { id: `${source.kind}:${source.id}`, title: item.title, url: '/discover' };
    }
    const theme = await getTheme(db, source.id);
    if (!theme.sparks.length) throw new ValidationError('This theme has no sparks to draft from.');
    return { id: `${source.kind}:${source.id}`, title: theme.theme, url: '/think' };
  },
  parseInput: input => {
    if (input['length'] !== 'short' && input['length'] !== 'long') throw new ValidationError('Choose Quick take or Article before starting.');
    if (input['mode'] === 'recheck') {
      if (typeof input['sourceJobId'] !== 'string'
        || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input['sourceJobId'])) {
        throw new ValidationError('A valid source draft is required for recheck.');
      }
      const post = parseBlogReviewBody(input['post']);
      if (post.slug || post.sourceUrl) throw new ValidationError('A blog draft recheck cannot change the source or slug.');
      return { mode: 'recheck', sourceJobId: input['sourceJobId'], post, length: input['length'] };
    }
    throw new ValidationError('New blog drafts must be commissioned through the workforce. Only an existing legacy draft can be rechecked here.');
  },
  run: async ({ db, jobId, attempt, subjectId, input, progress, signal }) => {
    const origin = (await db.query<{ requested_by: 'app' | 'chat'; conversation_id: string | null; session_exists: boolean }>(
      `SELECT j.requested_by,j.conversation_id,s.id IS NOT NULL AS session_exists
         FROM agent_jobs j LEFT JOIN ai_chat_sessions s ON s.id::text=j.conversation_id WHERE j.id=$1`, [jobId])).rows[0];
    if (!origin || origin.requested_by === 'chat' && (!origin.conversation_id || !origin.session_exists)) {
      throw new ValidationError('The originating chat is unavailable; its source exclusions cannot be checked.');
    }
    const exclusions = async (client: Pool | PoolClient = db, lock = false): Promise<Set<string>> => {
      if (origin.requested_by !== 'chat' || !origin.conversation_id) return new Set();
      const current = await client.query<{ excluded_sources: Array<{ id: string }> | null }>(
        `SELECT excluded_sources FROM ai_chat_sessions WHERE id=$1${lock ? ' FOR SHARE' : ''}`, [origin.conversation_id]);
      if (!current.rows[0]) throw new ValidationError('The originating chat is unavailable; its source exclusions cannot be checked.');
      return new Set((current.rows[0].excluded_sources ?? []).map(source => source.id));
    };
    const initialExclusions = await exclusions();
    const checkExclusions = async (client: Pool | PoolClient = db, lock = false): Promise<void> => {
      const current = await exclusions(client, lock);
      if ([...current].some(id => !initialExclusions.has(id))) {
        throw new ValidationError('The conversation has a new source exclusion. The saved draft remains unchanged; retry under the current restrictions.');
      }
    };
    setAiWorkflowStage('source-research');
    const source = subject(subjectId);
    const checkpoint = input['blogCheckpoint'];
    const saved = checkpoint && typeof checkpoint === 'object' && !Array.isArray(checkpoint)
      ? checkpoint as BlogCheckpoint : undefined;
    if (initialExclusions.size && (input['mode'] === 'recheck' && !saved
      || saved && (!Array.isArray(saved.sourceExclusionIds)
        || [...initialExclusions].some(id => !saved.sourceExclusionIds!.includes(id))))) {
      throw new ValidationError('The source exclusions changed. The saved draft is retained. Start a new workforce draft with the current source selection.');
    }
    const excluded = await expandBlogExclusions(db, initialExclusions);
    await checkExclusions();
    if (excluded.has(source.id) || excluded.has(subjectId)) {
      throw new ValidationError('The selected blog source is excluded from this conversation. Use it again before drafting.');
    }
    if (source.kind === 'discover' && excluded.size) {
      const item = await db.query<{ source_id: string | null }>('SELECT source_id FROM content_items WHERE id=$1', [source.id]);
      if (item.rows[0]?.source_id && excluded.has(item.rows[0].source_id)) {
        throw new ValidationError('The selected blog source is excluded from this conversation. Use it again before drafting.');
      }
    }
    let draft = saved?.draft;
    let evidence = saved?.evidence;
    let originalDraft = saved?.originalDraft;
    let voiceSamples = saved?.voiceSamples ?? [];
    let reviewBaseDraft = saved?.reviewBaseDraft;
    let stages = Array.isArray(saved?.stages) ? [...saved.stages] : [];
    let remediationUsed = saved?.remediationUsed === true || (!!saved?.draft && !saved.originalDraft);
    const save = async (candidate: BlogDraft, sourceEvidence: string): Promise<void> => {
      signal.throwIfAborted();
      currentAgentAttempt()?.budgetSignal?.throwIfAborted();
      const data = {
        ...jobData(jobId, subjectId, candidate, { verified: false, issues: ['Verification is not complete.'] }),
        workflow: { originalAvailable: !!originalDraft, stages, remediationUsed },
      };
      const tx = await db.connect();
      try {
        await tx.query('BEGIN');
        await checkExclusions(tx, true);
        const updated = await tx.query(
          `UPDATE agent_jobs SET input = jsonb_set(input, '{blogCheckpoint}', $3::jsonb), result = $4::jsonb, updated_at = NOW()
            WHERE id = $1 AND status = 'running' AND attempts = $2 AND lease_until>clock_timestamp()
              AND ($5::uuid IS NULL OR lease_owner=$5) RETURNING id`,
          [jobId, attempt, JSON.stringify({ draft: candidate, evidence: sourceEvidence, sourceExclusionIds: [...initialExclusions],
            ...(originalDraft ? { originalDraft } : {}),
            ...(reviewBaseDraft ? { reviewBaseDraft } : {}), voiceSamples, stages, remediationUsed }),
            JSON.stringify({ data, summary: 'The draft is saved and awaiting verification.' }), currentAgentAttempt()?.owner ?? null],
        );
        if (!updated.rowCount) throw new StaleBlogWorkerError('This blog job was interrupted; the current worker cannot overwrite its saved draft.');
        await tx.query('COMMIT');
      } catch (error) { await tx.query('ROLLBACK'); throw error; }
      finally { tx.release(); }
      draft = candidate;
      evidence = sourceEvidence;
    };
    if ((!draft || !evidence) && input['mode'] === 'recheck') {
      if (typeof input['sourceJobId'] !== 'string') throw new ValidationError('The source draft is unavailable.');
      const sourceCheckpoint = (await loadBlogRecheckCheckpoint(db, input['sourceJobId'], subjectId)).checkpoint;
      const post = parseBlogReviewBody(input['post']);
      if (post.slug || post.sourceUrl) throw new ValidationError('A blog draft recheck cannot change the source or slug.');
      const candidate: BlogDraft = {
        postType: post.postType, title: post.title, excerpt: post.excerpt, summary: post.summary,
        content: post.content, keyTakeaways: post.keyTakeaways, categories: post.categories, tags: post.tags,
        sourceUrl: sourceCheckpoint.draft.sourceUrl,
      };
      if (!hasArticleContent(candidate)) throw new ValidationError('The blog draft must contain article text.');
      originalDraft = sourceCheckpoint.originalDraft;
      reviewBaseDraft = sourceCheckpoint.draft;
      voiceSamples = sourceCheckpoint.voiceSamples ?? [];
      stages = Array.isArray(sourceCheckpoint.stages) ? [...sourceCheckpoint.stages] : [];
      remediationUsed = sourceCheckpoint.remediationUsed === true;
      progress('Saving the edited draft for recheck');
      await save(candidate, sourceCheckpoint.evidence);
    } else if (!draft || !evidence) {
      throw new ValidationError('There is no saved draft to resume. Start a new draft through the workforce.');
    } else {
      progress('Resuming review of the saved draft');
    }
    if (!draft || !evidence) throw new ValidationError('The saved draft and source evidence are required for verification.');
    if (!hasArticleContent(draft)) throw new ValidationError('The saved blog draft has no article content.');
    if (signal.aborted) throw new Error('The blog job is stopping.');
    const record = async (stage: string, result: unknown): Promise<void> => {
      if (signal.aborted) throw new Error('The blog job is stopping.');
      if (stage === 'remediationStarted') remediationUsed = true;
      stages = [...stages, { stage, result, at: new Date().toISOString() }];
      await save(draft!, evidence!);
      if (STAGE_PROGRESS[stage]) progress(STAGE_PROGRESS[stage]);
    };
    let verification: BlogVerification;
    setAiWorkflowStage('editorial-review');
    try {
      if (input['mode'] === 'recheck') {
        await checkExclusions();
        progress('Grounding your perspective and anonymising relevant experience');
        setAiWorkflowStage('author-context');
        const authorContext = await buildBlogAuthorContext(db, draft.title, getFoundryClient('blog-research'), excluded);
        progress('Checking official product documentation for the edited draft');
        setAiWorkflowStage('source-research');
        const researched = await researchBlogEvidence(evidence, getFoundryClient('blog-research'), undefined, draft);
        await save(draft, JSON.stringify({ ...JSON.parse(researched) as Record<string, unknown>, authorContext }));
        await record('sourceResearch', (JSON.parse(researched) as Record<string, unknown>)['research']);
        await record('authorContext', {
          insightCount: authorContext.insights.length, sourceCount: authorContext.sources.length, privacyChecked: true,
          withheldInsights: authorContext.withheldInsights,
        });
      }
      const completedParagraphs = new Set<string>();
      setAiWorkflowStage('editorial-review');
      const paragraphIssues: Array<{ field: 'title' | 'excerpt' | 'summary' | 'content' | 'keyTakeaways'; before: string; issues: string[] }> = [];
      for (const stage of stages) {
        if (stage.stage !== 'paragraphReview' || !stage.result || typeof stage.result !== 'object' || Array.isArray(stage.result)) continue;
        const item = stage.result as Record<string, unknown>;
        if (typeof item['id'] === 'string') completedParagraphs.add(item['id']);
        if (typeof item['field'] === 'string' && ['title', 'excerpt', 'summary', 'content', 'keyTakeaways'].includes(item['field'])
          && typeof item['before'] === 'string' && Array.isArray(item['issues']) && item['issues'].every(issue => typeof issue === 'string')) {
          paragraphIssues.push({ field: item['field'] as typeof paragraphIssues[number]['field'], before: item['before'], issues: item['issues'] });
        }
      }
      if (input['mode'] === 'recheck') {
        verification = await evaluateBlogRecheck(draft, { draft, evidence, ...(originalDraft ? { originalDraft } : {}),
          ...(reviewBaseDraft ? { reviewBaseDraft } : {}), stages, voiceSamples },
        record, (current, total) => progress(`Rechecking passage ${current.toString()} of ${total.toString()}`));
      } else {
        const result = await repairBlogDraft(draft, evidence, candidate => save(candidate, evidence!), undefined, {
          record, remediationUsed, originalDraft: originalDraft ?? draft, completedParagraphs, paragraphIssues,
          voiceSamples,
          paragraphResults: stages.filter(stage => stage.stage === 'paragraphReview').map(stage => stage.result),
          paragraphProgress: (current, total) => progress(`Reviewing paragraph or field ${current.toString()} of ${total.toString()}`),
          checkpointParagraph: async (candidate, result) => {
            if (signal.aborted) throw new Error('The blog job is stopping.');
            stages = [...stages, { stage: 'paragraphReview', result, at: new Date().toISOString() }];
            await save(candidate, evidence!);
          },
        });
        draft = result.draft;
        verification = result.verification;
      }
      const coverage = originalDraft
        ? paragraphReviewCoverage(originalDraft, stages, input['mode'] === 'recheck' ? reviewedDraftSignature(draft) : undefined)
        : ['The original draft is unavailable, so the paragraph review cannot be verified.'];
      if (coverage.length) verification = { ...verification, verified: false, issues: [...new Set([...verification.issues, ...coverage])] };
      if (verification.verified) {
        const exact = JSON.stringify([draft.postType, draft.title, draft.excerpt, draft.summary, draft.content, draft.keyTakeaways, draft.categories, draft.tags]);
        if (verifiedPost(draft) !== exact) throw new ValidationError('Publishing would change the draft. Edit and recheck it before sending.');
      }
    } catch (error) {
      if (signal.aborted || error instanceof StaleBlogWorkerError) throw error;
      const message = failureReason(error, 'The editorial check stopped on an unexpected error');
      console.error(`[blog-specialist] ${jobId} review did not complete: ${error instanceof Error ? error.name : 'unknown error'}`);
      verification = { verified: false, issues: [message] };
      await record('error', { message });
    }
    await record('publicationValidation', verification);
    await checkExclusions();
    setAiWorkflowOutcome(verification.verified ? 'ready' : 'review-blocked');
    return {
      data: {
        ...jobData(jobId, subjectId, draft, verification),
        workflow: { originalAvailable: !!originalDraft, stages, remediationUsed },
        ...(verification.verified ? { verifiedSignature: verifiedPost(draft) } : {}),
      },
      summary: verification.verified ? 'The blog draft is ready to review.' : 'The saved blog draft needs attention before it can be sent.',
      beforeCommit: (client): Promise<void> => checkExclusions(client, true),
    };
  },
});
