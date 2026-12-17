import type { Request, Response, NextFunction } from 'express';

/**
 * Request logger middleware.
 * Logs method, full route path (without the query string), status, and duration for every request.
 */
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();

  res.on('finish', () => {
    const duration = Date.now() - start;
    // Inside a mounted router req.path is router-relative ("/"), so prefix the mount path.
    console.warn(
      `[${new Date().toISOString()}] ${req.method} ${req.baseUrl}${req.path} → ${res.statusCode} (${duration}ms)`,
    );
  });

  next();
}
