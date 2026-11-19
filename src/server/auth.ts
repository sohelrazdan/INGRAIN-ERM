import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import type Database from 'better-sqlite3';
import type { UserRole } from '../shared/types';

export interface AuthUser {
  id: number;
  fullName: string;
  email: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const SESSION_COOKIE_NAME = 'ingrain_iresume_session';

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain: string, hash: string): boolean {
  return bcrypt.compareSync(plain, hash);
}

export function signAuthToken(user: AuthUser, secret: string): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
    },
    secret,
    { expiresIn: '12h' }
  );
}

export function verifyAuthToken(token: string, secret: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, secret) as unknown as {
      sub: number;
      email: string;
      fullName: string;
      role: UserRole;
    };
    if (!decoded || typeof decoded.sub !== 'number') return null;
    return {
      id: decoded.sub,
      email: decoded.email,
      fullName: decoded.fullName,
      role: decoded.role,
    };
  } catch {
    return null;
  }
}

export function createAuthMiddleware(db: Database.Database, jwtSecret: string) {
  const resolveUser = (req: Request): AuthUser | null => {
    const cookieToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const token = cookieToken || bearerToken;
    if (!token) return null;

    const payload = verifyAuthToken(token, jwtSecret);
    if (!payload) return null;

    // Confirm user still exists and is active in SQLite on every authenticated call
    const dbUser = db
      .prepare('SELECT id, full_name, email, role, is_active FROM hr_users WHERE id = ?')
      .get(payload.id) as
      | { id: number; full_name: string; email: string; role: UserRole; is_active: number }
      | undefined;

    if (!dbUser || !dbUser.is_active) return null;

    return {
      id: dbUser.id,
      fullName: dbUser.full_name,
      email: dbUser.email,
      role: dbUser.role,
    };
  };

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    const user = resolveUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Please sign in to INGRAIN iResume.' });
      return;
    }
    req.user = user;
    next();
  };

  const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    const user = resolveUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (user.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required for this action.' });
      return;
    }
    req.user = user;
    next();
  };

  const optionalAuth = (req: Request, _res: Response, next: NextFunction) => {
    const user = resolveUser(req);
    if (user) {
      req.user = user;
    }
    next();
  };

  return { requireAuth, requireAdmin, optionalAuth };
}
