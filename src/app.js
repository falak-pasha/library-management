import path from 'node:path';
import express from 'express';
import session from 'express-session';
import { config } from './config.js';
import { HttpError, translateDbError } from './errors.js';
import { requireAuth } from './middleware/auth.js';

import authRoutes from './routes/auth.js';
import dashboardRoutes from './routes/dashboard.js';
import bookRoutes from './routes/books.js';
import copyRoutes from './routes/copies.js';
import { authorRoutes, publisherRoutes, categoryRoutes } from './routes/catalogue.js';
import memberRoutes from './routes/members.js';
import loanRoutes from './routes/loans.js';
import reservationRoutes from './routes/reservations.js';
import fineRoutes from './routes/fines.js';
import staffRoutes from './routes/staff.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.isProduction) app.set('trust proxy', 1);

  // Basic security headers (no external scripts/styles are allowed to load).
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
    });
    next();
  });

  app.use(express.json({ limit: '100kb' }));
  app.use(session({
    name: 'lms.sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,                 // JavaScript cannot read the cookie
      sameSite: 'strict',             // blocks cross-site request forgery
      secure: config.isProduction,    // HTTPS-only when deployed
      maxAge: 8 * 60 * 60 * 1000,     // 8-hour working session
    },
  }));

  // API responses must never be cached.
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  app.use('/api/auth', authRoutes);                 // login is public; the rest checks itself
  app.use('/api', requireAuth);                     // everything below needs a login
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/books', bookRoutes);
  app.use('/api/copies', copyRoutes);
  app.use('/api/authors', authorRoutes);
  app.use('/api/publishers', publisherRoutes);
  app.use('/api/categories', categoryRoutes);
  app.use('/api/members', memberRoutes);
  app.use('/api/loans', loanRoutes);
  app.use('/api/reservations', reservationRoutes);
  app.use('/api/fines', fineRoutes);
  app.use('/api/staff', staffRoutes);
  app.use('/api', (req, res, next) => next(new HttpError(404, 'API route not found')));

  // Frontend (static HTML/CSS/JS)
  app.use(express.static(path.join(config.root, 'public'), { extensions: ['html'], index: 'index.html' }));

  // Central error handler: clear messages for users, full details only in the server log.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.parse.failed') err = new HttpError(400, 'Request body is not valid JSON');
    if (err?.type === 'entity.too.large') err = new HttpError(413, 'Request body is too large');
    const mapped = err instanceof HttpError ? err : translateDbError(err);
    if (mapped) {
      return res.status(mapped.status).json({ error: mapped.message, ...(mapped.details ? { details: mapped.details } : {}) });
    }
    console.error(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}:`, err?.code || '', err?.message);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

export default createApp();
