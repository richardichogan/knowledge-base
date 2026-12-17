import { Router } from 'express';
import { ownerProfile } from '../config/ownerProfile.js';

/** GET /api/owner — the owner-profile fields the web app shows or defaults to (configured in sync_state 'owner-profile'). */
export const ownerRouter = Router();
ownerRouter.get('/', (_req, res) => {
  const profile = ownerProfile();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: { firstName: profile.firstName, contentProjectId: profile.projects.content } });
});