import { Hono } from 'hono';
import type { AppEnv } from '../../env';
import { requireStaff } from '../../middleware/admin';
import { requireAuth } from '../../middleware/auth';
import { adminAiRoutes } from './ai';
import { adminContentRoutes } from './content';
import { adminAuthRoutes, adminCoreRoutes } from './core';
import { adminUserRoutes } from './users';

/**
 * /admin/*: вход (/me, /mfa/*) доступен персоналу сразу, остальные разделы — только после
 * проверки TOTP в этой сессии. Права разделов: модератор — контент и обратная связь,
 * админ — пользователи и ИИ, владелец — роли.
 */
export const adminRoutes = new Hono<AppEnv>()
  .use('*', requireAuth, requireStaff)
  .route('/', adminAuthRoutes)
  .route('/users', adminUserRoutes)
  .route('/content', adminContentRoutes)
  .route('/ai', adminAiRoutes)
  .route('/', adminCoreRoutes);
