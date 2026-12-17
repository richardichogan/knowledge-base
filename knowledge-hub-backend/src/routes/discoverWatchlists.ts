import { Router, type RequestHandler } from 'express';
import { getDb } from '../db/db.js';
import { listWatchlists, saveWatchlist, getWatchlist, watchlistHistory, watchlistBaselines, watchlistCompanyKnowledge, runWatchlist, watchlistId } from '../services/discoverWatchlists.js';
import { listInterestWeights, saveInterestWeight } from '../services/discoverInterests.js';
import { HTTP_STATUS } from '../config/constants.js';
import { positiveInteger } from '../utils/queryValidation.js';
import { ValidationError } from '../types/errors.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { acquireNewWatchlistEdit, acquireWatchlistEdit, createWatchlistOnce, createWatchlistWithoutDraft, discardNewWatchlistDraft, discardWatchlistDraft,
  renewNewWatchlistEdit, renewWatchlistEdit, releaseNewWatchlistEdit, releaseWatchlistEdit, saveNewWatchlistDraft, saveWatchlistDraft, withWatchlistMutation } from '../services/watchlistDrafts.js';

export const discoverMonitoringRouter = Router();
const handle = (action: (req: Parameters<RequestHandler>[0]) => Promise<unknown>, created = false): RequestHandler => (req, res, next) => {
  void action(req).then(data => { res.status(created ? HTTP_STATUS.CREATED : HTTP_STATUS.OK).json({ success: true, data }); }).catch(next);
};
const owner = (req: Parameters<RequestHandler>[0]): string => {
  const id = (req as AuthenticatedRequest).userId;
  if (!id) throw new ValidationError('The signed-in user identity is required.');
  return id;
};
discoverMonitoringRouter.get('/watchlists', handle(() => listWatchlists(getDb())));
discoverMonitoringRouter.post('/watchlists', handle(req => {
  const body = req.body as Record<string, unknown> | undefined;
  const token = body?.['creationToken'];
  const ownerId = owner(req);
  if (token === undefined) return createWatchlistWithoutDraft(getDb(), ownerId, req.body);
  if (typeof token !== 'string') throw new ValidationError('Invalid creation token.');
  if (body?.['editToken'] !== undefined || body?.['draftSequence'] !== undefined) {
    if (typeof body['editToken'] !== 'string' || typeof body['draftSequence'] !== 'number'
      || !Number.isSafeInteger(body['draftSequence']) || body['draftSequence'] < 1) throw new ValidationError('A current new watchlist edit and draft sequence are required.');
    return createWatchlistOnce(getDb(), token, req.body, { owner: ownerId,
      token: body['editToken'], sequence: body['draftSequence'] });
  }
  return createWatchlistOnce(getDb(), token, req.body, undefined, ownerId);
}, true));
discoverMonitoringRouter.post('/watchlist-new/edit', handle(req => {
  const body = req.body as Record<string, unknown> | undefined;
  if (typeof body?.['creationToken'] !== 'string' || (body['takeover'] !== undefined && typeof body['takeover'] !== 'boolean')) {
    throw new ValidationError('A creation token and valid takeover flag are required.');
  }
  return acquireNewWatchlistEdit(getDb(), owner(req), body['creationToken'], body['takeover'] === true);
}));
discoverMonitoringRouter.put('/watchlist-new/edit', handle(async req => {
  const body = req.body as Record<string, unknown> | undefined;
  if (typeof body?.['token'] !== 'string') throw new ValidationError('An edit token is required.');
  await renewNewWatchlistEdit(getDb(), owner(req), body['token']);
  return { renewed: true };
}));
discoverMonitoringRouter.put('/watchlist-new/draft', handle(async req => {
  const body = req.body as Record<string, unknown> | undefined;
  if (typeof body?.['token'] !== 'string' || typeof body['creationToken'] !== 'string') throw new ValidationError('An edit token and creation token are required.');
  await saveNewWatchlistDraft(getDb(), owner(req), body['token'], body['creationToken'], body['draft'], body['sequence']);
  return { saved: true };
}));
discoverMonitoringRouter.post('/watchlist-new/draft/discard', handle(async req => {
  const body = req.body as Record<string, unknown> | undefined;
  if (typeof body?.['token'] !== 'string') throw new ValidationError('An edit token is required.');
  await discardNewWatchlistDraft(getDb(), owner(req), body['token'], body['sequence']);
  return { discarded: true };
}));
discoverMonitoringRouter.post('/watchlist-new/edit/release', handle(async req => {
  const body = req.body as Record<string, unknown> | undefined;
  if (typeof body?.['token'] !== 'string') throw new ValidationError('An edit token is required.');
  await releaseNewWatchlistEdit(getDb(), owner(req), body['token']);
  return { released: true };
}));
discoverMonitoringRouter.get('/watchlists/:id', handle(req => getWatchlist(getDb(), watchlistId(req.params['id']))));
discoverMonitoringRouter.put('/watchlists/:id', handle(req => {
  const id = watchlistId(req.params['id']);
  const body = req.body as Record<string, unknown>;
  return withWatchlistMutation(getDb(), id, { ...(typeof body?.['editToken'] === 'string' && { token: body['editToken'] }),
    ...(typeof body?.['draftSequence'] === 'number' && { sequence: body['draftSequence'] }), input: body, revision: body?.['revision'] },
  client => saveWatchlist(client, body, id, body?.['revision']));
}));
discoverMonitoringRouter.post('/watchlists/:id/edit', handle(req => {
  const body = req.body as Record<string, unknown> | undefined;
  if (body?.['takeover'] !== undefined && typeof body['takeover'] !== 'boolean') throw new ValidationError('Invalid takeover flag.');
  return acquireWatchlistEdit(getDb(), watchlistId(req.params['id']), body?.['takeover'] === true);
}));
discoverMonitoringRouter.put('/watchlists/:id/edit', handle(async req => {
  const body = req.body as Record<string, unknown> | undefined;
  if (typeof body?.['token'] !== 'string') throw new ValidationError('An edit token is required.');
  await renewWatchlistEdit(getDb(), watchlistId(req.params['id']), body['token']);
  return { renewed: true };
}));
discoverMonitoringRouter.put('/watchlists/:id/draft', handle(async req => {
  const body = req.body as Record<string, unknown> | undefined;
  if (typeof body?.['token'] !== 'string') throw new ValidationError('An edit token is required.');
  await saveWatchlistDraft(getDb(), watchlistId(req.params['id']), body['token'], body['draft'], body['revision'], body['sequence']);
  return { saved: true };
}));
discoverMonitoringRouter.post('/watchlists/:id/draft/discard', handle(async req => {
  const body = req.body as Record<string, unknown> | undefined;
  if (typeof body?.['token'] !== 'string') throw new ValidationError('An edit token is required.');
  await discardWatchlistDraft(getDb(), watchlistId(req.params['id']), body['token'], body['sequence']);
  return { discarded: true };
}));
discoverMonitoringRouter.post('/watchlists/:id/edit/release', handle(async req => {
  const body = req.body as Record<string, unknown> | undefined;
  if (typeof body?.['token'] !== 'string') throw new ValidationError('An edit token is required.');
  await releaseWatchlistEdit(getDb(), watchlistId(req.params['id']), body['token']);
  return { released: true };
}));
discoverMonitoringRouter.get('/watchlists/:id/runs', handle(req => watchlistHistory(getDb(), watchlistId(req.params['id']), {
  page: positiveInteger(req.query['page'], 'page', 1),
})));
discoverMonitoringRouter.get('/watchlists/:id/baselines', handle(req => watchlistBaselines(getDb(), watchlistId(req.params['id']))));
discoverMonitoringRouter.get('/watchlists/:id/companies', handle(req => watchlistCompanyKnowledge(getDb(), watchlistId(req.params['id']))));
discoverMonitoringRouter.post('/watchlists/:id/run', handle(req => runWatchlist(getDb(), watchlistId(req.params['id']))));
discoverMonitoringRouter.get('/interests', handle(() => listInterestWeights(getDb())));
discoverMonitoringRouter.put('/interests', handle(req => saveInterestWeight(getDb(), req.body)));
