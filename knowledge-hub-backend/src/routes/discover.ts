import { isContentFormat } from '../integrations/cms/formatFit.js';
import { recordAiDecision } from '../ai/aiLedger.js';
import { Router } from 'express';
import { positiveInteger } from '../utils/queryValidation.js';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { hasCronSecret } from '../middleware/auth.js';
import { HTTP_STATUS } from '../config/constants.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import { addDiscoverySource, syncDiscoveryFeeds } from '../integrations/discovery/feedSync.js';
import { setDiscoverFeedback, setDiscoverPublishedUrl, setDiscoverWorkflowState, VALID_STATES, type WorkflowState } from '../services/discoverWorkflow.js';
import { discoverPublishingAvailability } from '../services/discoverPublishingAvailability.js';
import { NO_SOURCE_TEXT_MESSAGE } from '../ai/sourceReader.js';
import { legacyBlogDraftStart } from './agentJobs.js';
import { BLOG_CATEGORIES } from '../ai/blogHouseStyle.js';
import { parsePublishBody } from '../services/blogPublisher.js';
import { ValidationError, WriteActionNotConfirmedError } from '../types/errors.js';
import { blueskyConfigured } from '../integrations/social/bluesky.js';
import { LINKEDIN_POST_LIMIT, composeLinkedInText, getLinkedInMember, linkedinConfigured } from '../integrations/social/linkedin.js';
import { getDiscoverParking, saveDiscoverParking, removeDiscoverParking } from '../services/discoverParking.js';
import { readYouTubeVideo } from '../integrations/discovery/youtube.js';
import { collectYouTubeEvidence } from '../integrations/discovery/youtubeEvidence.js';
import { upsertContentItem } from '../db/queries.js';
import { getPublisherSummary } from '../services/discoverSummary.js';
import { discoverSourceCounts, isDiscoverSort, listDiscoverFeed, type DiscoverItem } from '../services/discoverFeed.js';
import { deleteDiscoverFeed, listDiscoverFeeds, updateDiscoverFeed } from '../services/discoverFeedSources.js';
import { discoverScoreStatus, scoreDiscoverBatch } from '../services/discoverScoring.js';
import { draftDiscoverSocialPost, postDiscoverToBluesky, postDiscoverToLinkedIn, publishDiscoverBlogPost } from '../services/discoverPublishing.js';

export type { DiscoverItem, WorkflowState };

export const discoverRouter = Router();

discoverRouter.get('/:id/publisher-summary', (req, res, next): void => {
  void getPublisherSummary(getDb(), req.params['id'] ?? '')
    .then(data => { res.json({ success: true, data }); }).catch(next);
});

discoverRouter.get('/blog-categories', (_req: Request, res: Response): void => {
  res.json({ success: true, data: BLOG_CATEGORIES });
});

const DISCOVER_PAGE_SIZE_DEFAULT = 50;
const DISCOVER_PAGE_SIZE_MAX = 100;
const DISCOVER_ENUM_MAX_LENGTH = 32;
const BLUESKY_REQUEST_MAX_CHARS = 2000;
const VIDEO_URL_MAX_CHARS = 2048;
const DISCOVER_FILTER_MAX_LENGTH = 256;
const DISCOVER_BOOLEAN_MAX_LENGTH = 5;
const ASCII_SPACE = 32;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function queryText(value: unknown, name: string, maximum: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > maximum || [...value].some(character => character.charCodeAt(0) < ASCII_SPACE)) {
    throw new ValidationError(`Invalid ${name}`);
  }
  return value.trim() || undefined;
}

discoverRouter.get('/linkedin-account', (_req: Request, res: Response, next: NextFunction): void => {
  void getLinkedInMember().then(member => { res.json({ success: true, data: member }); }).catch(next);
});

discoverRouter.get('/:id/publishing-availability', (req, res, next): void => {
  const id = req.params['id'];
  if (!id || !UUID.test(id)) { next(new ValidationError('Invalid Discover item ID')); return; }
  void discoverPublishingAvailability(getDb(), id)
    .then(data => { res.json({ success: true, data }); }).catch(next);
});

discoverRouter.post('/:id/linkedin-draft', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const format = (req.body as { format?: unknown } | undefined)?.format ?? 'linkedin';
      if (format !== 'linkedin' && format !== 'short') {
        res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Unsupported social draft format' } });
        return;
      }
      const id = req.params['id'];
      if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
        res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Invalid Discover item ID' } });
        return;
      }
      const result = await draftDiscoverSocialPost(getDb(), id, format);
      if (result.kind === 'not-found') {
        res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, error: { code: 'NOT_FOUND', message: 'Discover item not found' } });
        return;
      }
      if (result.kind === 'no-source') {
        res.status(HTTP_STATUS.BAD_REQUEST).json({ success: false, error: { code: 'BAD_REQUEST', message: NO_SOURCE_TEXT_MESSAGE } });
        return;
      }
      const { draft, source } = result;
      res.json({ success: true, data: { ...draft, blueskyConfigured: blueskyConfigured(), blueskyPostUrl: source.bluesky_post_url,
        linkedinConfigured: linkedinConfigured(), linkedinPostUrl: source.linkedin_post_url ?? null, linkedinPostStatus: source.linkedin_post_status ?? null } });
    } catch (err) { next(err); }
  })();
});

discoverRouter.post('/:id/linkedin-post', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const id = req.params['id'];
      if (!id || !UUID.test(id)) throw new ValidationError('Invalid Discover item ID');
      const body = req.body as { post?: unknown; memberId?: unknown; confirmed?: unknown } | undefined;
      if (body?.confirmed !== true) throw new WriteActionNotConfirmedError();
      if (typeof body.post !== 'string' || body.post.length > LINKEDIN_POST_LIMIT) throw new ValidationError('Post text is required and must fit LinkedIn.');
      if (typeof body.memberId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(body.memberId)) {
        throw new ValidationError('Review the connected LinkedIn account before posting.');
      }
      composeLinkedInText(body.post, null);
      const copy = body.post;
      const memberId = body.memberId;
      const db = getDb();
      res.json({ success: true, data: await postDiscoverToLinkedIn(db, id, copy, memberId) });
    } catch (err) { next(err); }
  })();
});

discoverRouter.post('/:id/bluesky-post', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const id = req.params['id'];
      if (!id || !UUID.test(id)) throw new ValidationError('Invalid Discover item ID');
      const copy = (req.body as { post?: unknown } | undefined)?.post;
      if (typeof copy !== 'string' || copy.length > BLUESKY_REQUEST_MAX_CHARS) throw new ValidationError('Post text is required.');
      const db = getDb();
      res.json({ success: true, data: await postDiscoverToBluesky(db, id, copy) });
    } catch (err) { next(err); }
  })();
});

discoverRouter.post('/:id/blog-draft', legacyBlogDraftStart('discover'));

discoverRouter.post('/:id/blog-publish', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const id = req.params['id'];
      if (!id || !UUID.test(id)) throw new ValidationError('Invalid Discover item ID');
      const post = parsePublishBody(req.body);
      const jobId = (req.body as { jobId?: unknown } | undefined)?.jobId;
      const publishWithOpenFindings = (req.body as { publishWithOpenFindings?: unknown } | undefined)?.publishWithOpenFindings === true;
      const userId = 'userId' in req && typeof req.userId === 'string' ? req.userId : undefined;
      const sent = await publishDiscoverBlogPost(getDb(), id, post, jobId, userId, publishWithOpenFindings);
      res.status(sent.httpStatus).json(sent.payload);
    } catch (err) { next(err); }
  })();
});

discoverRouter.get('/:id/parking', (req: Request, res: Response, next: NextFunction): void => {
  void getDiscoverParking(getDb(), req.params['id'] ?? '')
    .then(data => { res.json({ success: true, data }); }).catch(next);
});
discoverRouter.put('/:id/parking', (req: Request, res: Response, next: NextFunction): void => {
  void saveDiscoverParking(getDb(), req.params['id'] ?? '', req.body as unknown)
    .then(data => { res.json({ success: true, data }); }).catch(next);
});
discoverRouter.delete('/:id/parking', (req: Request, res: Response, next: NextFunction): void => {
  void removeDiscoverParking(getDb(), req.params['id'] ?? '')
    .then(() => { res.json({ success: true, data: null }); }).catch(next);
});

// The parking pool shares article hydration but never filters by workflow state.
const serveDiscoverFeed = (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const isParking = req.path === '/parking-lot';
      const state = queryText(req.query['state'], 'state', DISCOVER_ENUM_MAX_LENGTH) ?? 'to-review';
      if (!VALID_STATES.some(value => value === state)) throw new ValidationError('Unsupported Discovery state');
      const sort = queryText(req.query['sort'], 'sort', DISCOVER_ENUM_MAX_LENGTH) ?? 'weighted';
      if (!isDiscoverSort(sort)) throw new ValidationError('Unsupported Discovery sort');
      const formatParam = queryText(req.query['format'], 'format', DISCOVER_ENUM_MAX_LENGTH);
      if (formatParam !== undefined && !isContentFormat(formatParam)) throw new ValidationError('Unsupported Discovery format');
      const format = formatParam;
      const sourceFilter = queryText(req.query['source'], 'source', DISCOVER_FILTER_MAX_LENGTH);
      const titleFilter = queryText(req.query['title'], 'title', DISCOVER_FILTER_MAX_LENGTH);
      // One article by id, whatever its state or current ranking: a link to an article must always be able to show it.
      const idFilter = queryText(req.query['id'], 'id', DISCOVER_FILTER_MAX_LENGTH);
      if (idFilter !== undefined && (isParking || !UUID.test(idFilter))) throw new ValidationError('Invalid Discover item ID');
      const page = positiveInteger(req.query['page'], 'page', 1);
      const pageSize = positiveInteger(req.query['pageSize'], 'pageSize', DISCOVER_PAGE_SIZE_DEFAULT, DISCOVER_PAGE_SIZE_MAX);
      const offset = (page - 1) * pageSize;
      if (!Number.isSafeInteger(offset)) throw new ValidationError('Discovery page is too large');
      const filteredParam = queryText(req.query['filtered'], 'filtered', DISCOVER_BOOLEAN_MAX_LENGTH);
      if (filteredParam !== undefined && filteredParam !== 'true') throw new ValidationError('Invalid filtered view.');
      const filtered = filteredParam === 'true';
      if (isParking && filtered) throw new ValidationError('The parking lot is independent of the filtered-out view.');

      const { items, total } = await listDiscoverFeed(db, {
        isParking, state, sort, format, sourceFilter, titleFilter, idFilter, filtered, pageSize, offset,
      });

      const response: ApiSuccess<{ items: DiscoverItem[]; total: number; page: number; pageSize: number }> = {
        success: true,
        data: { items, total, page, pageSize },
      };
      res.json(response);
    } catch (err) {
      next(err);
    }
  })();
};
discoverRouter.get('/', serveDiscoverFeed);
discoverRouter.get('/parking-lot', serveDiscoverFeed);

// ── GET /api/discover/sources ─────────────────────────────────────────────────
discoverRouter.get('/sources', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const state = req.query['state'] as string | undefined;
      const sources = await discoverSourceCounts(db, state);
      const response: ApiSuccess<typeof sources> = { success: true, data: sources };
      res.json(response);
    } catch (err) {
      next(err);
    }
  })();
});

// ── PUT /api/discover/:id/feedback ───────────────────────────────────────────
// Thumbs up/down teaches source ranking (learnedSourceSql); a down-vote also archives
// a To review article. vote=null clears it. Dismiss/Archive change state only and never teach ranking.
discoverRouter.put('/:id/feedback', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const vote = (req.body as { vote?: unknown }).vote;
      if (vote !== 'up' && vote !== 'down' && vote !== null) throw new ValidationError('vote must be up, down or null');
      const row = await setDiscoverFeedback(getDb(), req.params['id'], vote);
      if (row === undefined) {
        res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, error: { code: 'NOT_FOUND', message: 'Item not found' } });
        return;
      }
      recordAiDecision(getDb(), { kind: vote === null ? 'feedback-cleared' : vote === 'up' ? 'thumbs-up' : 'thumbs-down', agent: 'discover-picks',
        targetType: 'discovered-article', targetId: String(req.params['id']), details: { workflowState: row.workflowState } });
      res.json({ success: true, data: { feedbackVote: vote, workflowState: row.workflowState } });
    } catch (err) {
      next(err);
    }
  })();
});

// ── PATCH /api/discover/:id/workflow ─────────────────────────────────────────
discoverRouter.patch('/:id/workflow', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { id } = req.params;
      const { state } = req.body as { state: WorkflowState };

      if (!VALID_STATES.includes(state)) {
        res.status(HTTP_STATUS.BAD_REQUEST).json({
          success: false,
          error: { code: 'BAD_REQUEST', message: `Invalid state: ${state}` },
        });
        return;
      }

      const db = getDb();
      const stored = await setDiscoverWorkflowState(db, id, state);

      if (stored === null) {
        res.status(HTTP_STATUS.NOT_FOUND).json({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Item not found' },
        });
        return;
      }

      res.json({ success: true, data: { state: stored } });
    } catch (err) {
      next(err);
    }
  })();
});

// ── Feed sources (where discovery looks) ─────────────────────────────────────

function feedBody(req: Request): { title: string; feedUrl: string; groupName: string } {
  const b = req.body as { title?: unknown; feedUrl?: unknown; groupName?: unknown };
  return {
    title: typeof b.title === 'string' ? b.title.trim() : '',
    feedUrl: typeof b.feedUrl === 'string' ? b.feedUrl.trim() : '',
    groupName: typeof b.groupName === 'string' && b.groupName.trim() !== '' ? b.groupName.trim() : 'Other',
  };
}

// ── GET /api/discover/feeds ───────────────────────────────────────────────────
discoverRouter.get('/feeds', (_req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      res.json({ success: true, data: await listDiscoverFeeds(getDb()) });
    } catch (err) { next(err); }
  })();
});

discoverRouter.post('/videos', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const raw: unknown = (req.body as { url?: unknown }).url;
      if (typeof raw !== 'string' || raw.length > VIDEO_URL_MAX_CHARS) throw new ValidationError('Enter a YouTube video URL.');
      const video = await readYouTubeVideo(raw);
      const evidence = await collectYouTubeEvidence(video);
      const discoveredAt = new Date().toISOString();
      const result = await upsertContentItem(getDb(), {
        source: 'discovered-article', sourceId: `youtube-${video.videoId}`, title: video.title,
        summary: `YouTube - ${video.channel} - ${evidence.metadata['contentBasis'] === 'captions' ? 'public captions' : 'description only'}`, body: evidence.body,
        publishedAt: (video.publishedAt ?? new Date()).toISOString(), url: video.url, projectContext: 'msft-blog',
        tags: [video.channel], metadata: {
          sourceTitle: video.channel, sourceGroup: 'YouTube', contentKind: 'youtube-video', videoId: video.videoId,
          durationSeconds: video.durationSeconds, ...evidence.metadata,
          discoveredAt, publicationDateKnown: video.publishedAt !== null, status: 'new',
        },
      });
      res.status(result.isNew ? HTTP_STATUS.CREATED : HTTP_STATUS.OK).json({ success: true, data: { id: result.id, title: video.title, isNew: result.isNew } });
    } catch (err) { next(err); }
  })();
});

// ── POST /api/discover/feeds — add a source (checked first, so a bad address is reported straight away) ──
discoverRouter.post('/feeds', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { title, feedUrl, groupName } = feedBody(req);
      const source = await addDiscoverySource(getDb(), title, feedUrl, groupName);
      res.status(HTTP_STATUS.CREATED).json({ success: true, data: source });
    } catch (err) { next(err); }
  })();
});

// ── PATCH /api/discover/feeds/:id — switch on/off, rename ───────────────────
discoverRouter.patch('/feeds/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const b = req.body as { isActive?: unknown; title?: unknown; groupName?: unknown };
      const source = await updateDiscoverFeed(getDb(), req.params['id'], {
        isActive: typeof b.isActive === 'boolean' ? b.isActive : null,
        title: typeof b.title === 'string' && b.title.trim() !== '' ? b.title.trim() : null,
        groupName: typeof b.groupName === 'string' && b.groupName.trim() !== '' ? b.groupName.trim() : null,
      });
      if (source === undefined) { res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, error: { code: 'NOT_FOUND', message: 'Source not found' } }); return; }
      res.json({ success: true, data: source });
    } catch (err) { next(err); }
  })();
});

// ── DELETE /api/discover/feeds/:id — stop reading it (its articles stay) ─────
discoverRouter.delete('/feeds/:id', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      await deleteDiscoverFeed(getDb(), req.params['id']);
      res.json({ success: true });
    } catch (err) { next(err); }
  })();
});

// ── POST /api/discover/feeds/check — read all sources now (runs in the background) ──
discoverRouter.post('/feeds/check', (_req: Request, res: Response): void => {
  void syncDiscoveryFeeds(getDb()).catch((err: unknown) => { console.error('[Discovery] manual check failed:', err); });
  res.status(HTTP_STATUS.ACCEPTED).json({ success: true, data: { started: true } });
});

// ── PATCH /api/discover/:id/published-url ─────────────────────────────────────
discoverRouter.patch('/:id/published-url', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { id } = req.params;
      const { publishedUrl } = req.body as { publishedUrl: string | null };

      const db = getDb();
      if (!await setDiscoverPublishedUrl(db, id, publishedUrl)) {
        res.status(HTTP_STATUS.NOT_FOUND).json({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Item not found' },
        });
        return;
      }

      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  })();
});

// ── GET /api/discover/admin/score-status ──────────────────────────────────────
// Returns count of unscored articles and a sample of their titles/URLs for diagnosis.
discoverRouter.get('/admin/score-status', (req: Request, res: Response, next: NextFunction): void => {
  if (!hasCronSecret(req)) { res.status(HTTP_STATUS.UNAUTHORISED).json({ success: false, error: { code: 'UNAUTHORISED', message: 'Bad secret' } }); return; }
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      res.json({ success: true, data: await discoverScoreStatus(db) });
    } catch (err) {
      next(err);
    }
  })();
});

// ── POST /api/discover/admin/score-batch ──────────────────────────────────────
// Triggers immediate scoring of the next batch (up to 10) of unscored articles.
discoverRouter.post('/admin/score-batch', (req: Request, res: Response, next: NextFunction): void => {
  if (!hasCronSecret(req)) { res.status(HTTP_STATUS.UNAUTHORISED).json({ success: false, error: { code: 'UNAUTHORISED', message: 'Bad secret' } }); return; }
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      res.json({ success: true, data: await scoreDiscoverBatch(db) });
    } catch (err) {
      next(err);
    }
  })();
});
