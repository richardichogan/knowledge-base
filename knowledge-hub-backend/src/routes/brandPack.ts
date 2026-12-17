import { Router } from 'express';
import { getDb } from '../db/db.js';
import { loadBrandPack } from '../services/brandPack.js';

/** GET /api/brand-pack — the owner's brand artwork for script visuals (null when none is configured). */
export const brandPackRouter = Router();
brandPackRouter.get('/', (_req, res, next) => {
  void loadBrandPack(getDb()).then(data => {
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json({ success: true, data });
  }).catch(next);
});