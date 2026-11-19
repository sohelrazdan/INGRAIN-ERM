import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import type Database from 'better-sqlite3';
import {
  createAuthMiddleware,
  hashPassword,
  SESSION_COOKIE_NAME,
  signAuthToken,
  verifyPassword,
} from './auth';
import { createSystemBackup, listSystemBackups } from './backup';
import {
  executeLegacyDemoCleanup,
  generateNextCandidateCode,
  initializeDatabase,
  logAudit,
  previewLegacyDemoData,
} from './db';
import {
  buildReportTable,
  generateCsv,
  generateExcelBuffer,
  type ExportCandidateRow,
} from './exports';
import { extractDocumentText } from './extractor';
import { StructuredLogger } from './logger';
import {
  AiAnalysisWorker,
  runSampleResumeAnalysisTest,
  testOllamaConnection,
} from './ollama';
import {
  APPLICATION_STATUSES,
  INTERVIEW_OUTCOMES,
  INTERVIEW_TYPES,
  type ApplicationStatus,
  type CandidateDetail,
  type CandidateDocument,
  type CandidateListItem,
  type DashboardSummary,
  type InterviewRecord,
  type JobPosition,
  type ReportType,
  type ResumeAiAnalysis,
} from '../shared/types';
import {
  displayNoticePeriod,
  findDuplicateMatches,
  getExperienceBucket,
  isValidApplicationStatus,
  normalizeIndianMobile,
  validateCandidatePayload,
  validateFileMagicBytes,
} from '../shared/validation';

export interface CreateAppOptions {
  dbPath: string;
  uploadDir: string;
  backupDir: string;
  jwtSecret: string;
  logger?: StructuredLogger;
  cookieSecure?: boolean;
  seedSampleCandidates?: boolean;
  maxUploadMb?: number;
  publicApplyRateLimitMax?: number;
  loginRateLimitMax?: number;
}

const RESUME_ALLOWED_EXTS = new Set(['pdf', 'docx']);
const PORTFOLIO_ALLOWED_EXTS = new Set(['pdf', 'docx', 'pptx', 'jpg', 'jpeg', 'png']);

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string') return forwarded.split(',')[0].trim();
  return req.socket?.remoteAddress || '127.0.0.1';
}

function createRateLimiter(config: { windowMs: number; max: number; message: string }) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: express.NextFunction) => {
    const ip = getClientIp(req);
    const now = Date.now();
    const cutoff = now - config.windowMs;
    const recent = (hits.get(ip) || []).filter((ts) => ts > cutoff);
    if (recent.length >= config.max) {
      res.setHeader('Retry-After', String(Math.ceil(config.windowMs / 1000)));
      res.status(429).json({ error: config.message });
      return;
    }
    recent.push(now);
    hits.set(ip, recent);
    // Periodically prune stale IP keys to bound memory usage
    if (hits.size > 2000) {
      for (const [key, timestamps] of hits.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          hits.delete(key);
        }
      }
    }
    next();
  };
}

export function createApp(options: CreateAppOptions) {
  const logger = options.logger ?? new StructuredLogger();
  const db = initializeDatabase({
    dbPath: options.dbPath,
    uploadDir: options.uploadDir,
    seedSampleCandidates: options.seedSampleCandidates ?? false,
  });

  const aiWorker = new AiAnalysisWorker(db, logger);
  const { requireAuth, requireAdmin, optionalAuth } = createAuthMiddleware(db, options.jwtSecret);
  const maxBytes = (options.maxUploadMb ?? Number(process.env.MAX_UPLOAD_MB || 15)) * 1024 * 1024;

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxBytes,
      files: 10,
    },
  });

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const mapAnalysisRow = (row: Record<string, unknown> | undefined): ResumeAiAnalysis | null => {
    if (!row) return null;
    return {
      id: Number(row.id),
      candidateId: Number(row.candidate_id),
      applicationId: Number(row.application_id),
      documentId: row.document_id ? Number(row.document_id) : null,
      status: row.status as ResumeAiAnalysis['status'],
      modelName: (row.model_name as string) || null,
      ollamaBaseUrl: (row.ollama_base_url as string) || null,
      professionalSummary: (row.professional_summary as string) || null,
      extractedInfo: parseJsonSafe(row.extracted_info_json as string, null),
      jobRelevantExperience: (row.job_relevant_experience as string) || null,
      keyStrengths: parseJsonSafe(row.key_strengths_json as string, []),
      verificationItems: parseJsonSafe(row.verification_items_json as string, []),
      interviewQuestions: parseJsonSafe(row.interview_questions_json as string, []),
      discrepancies: parseJsonSafe(row.discrepancies_json as string, []),
      aiLimitationsNote: (row.ai_limitations_note as string) || null,
      errorMessage: (row.error_message as string) || null,
      attempts: Number(row.attempts || 0),
      createdAt: String(row.created_at),
      completedAt: (row.completed_at as string) || null,
      updatedAt: String(row.updated_at),
    };
  };

  async function saveUploadedDocument(params: {
    candidateId: number;
    file: Express.Multer.File;
    docType: 'resume' | 'portfolio';
    uploadedByUserId: number | null;
  }): Promise<{ documentId: number; extractionStatus: string; extractionReason?: string }> {
    const ext = path.extname(params.file.originalname).toLowerCase().replace(/^\./, '');
    const allowed = params.docType === 'resume' ? RESUME_ALLOWED_EXTS : PORTFOLIO_ALLOWED_EXTS;

    if (!allowed.has(ext)) {
      throw new Error(
        params.docType === 'resume'
          ? 'Resume must be a PDF or DOCX file.'
          : 'Portfolio files must be PDF, DOCX, PPTX, JPG, or PNG.'
      );
    }

    const sigCheck = validateFileMagicBytes(params.file.buffer, ext);
    if (!sigCheck.valid) {
      throw new Error(sigCheck.reason || 'File content does not match its extension.');
    }

    const storedFilename = `${crypto.randomUUID()}.${ext}`;
    const targetPath = path.join(options.uploadDir, storedFilename);
    fs.mkdirSync(options.uploadDir, { recursive: true });
    fs.writeFileSync(targetPath, params.file.buffer);

    const sha256 = crypto.createHash('sha256').update(params.file.buffer).digest('hex');

    let extractedText = '';
    let extractionStatus: 'pending' | 'completed' | 'manual_review_required' | 'failed' = 'completed';
    let extractionReason: string | undefined;

    if (params.docType === 'resume') {
      const extracted = await extractDocumentText(targetPath, params.file.originalname);
      extractedText = extracted.text;
      extractionStatus = extracted.status;
      extractionReason = extracted.reason;
    }

    const info = db
      .prepare(
        `INSERT INTO candidate_documents (
          candidate_id, doc_type, original_filename, stored_filename, mime_type,
          size_bytes, sha256_hash, extracted_text, extraction_status, uploaded_by_user_id, uploaded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.candidateId,
        params.docType,
        params.file.originalname,
        storedFilename,
        params.file.mimetype || 'application/octet-stream',
        params.file.size,
        sha256,
        extractedText,
        extractionStatus,
        params.uploadedByUserId,
        new Date().toISOString()
      );

    return {
      documentId: Number(info.lastInsertRowid),
      extractionStatus,
      extractionReason,
    };
  }

  function queryFilteredCandidates(query: Record<string, unknown>): CandidateListItem[] {
    const where: string[] = ['c.is_archived = 0'];
    const params: unknown[] = [];

    const includeDrafts = query.includeDrafts === 'true' || query.includeDrafts === '1';
    if (!includeDrafts) {
      where.push('c.is_draft = 0');
    }

    if (query.search && String(query.search).trim()) {
      const term = `%${String(query.search).trim()}%`;
      where.push(
        '(c.full_name LIKE ? OR c.candidate_code LIKE ? OR c.email LIKE ? OR c.contact_number LIKE ? OR c.city LIKE ? OR c.state LIKE ? OR p.title LIKE ?)'
      );
      params.push(term, term, term, term, term, term, term);
    }

    if (query.positionId && Number(query.positionId) > 0) {
      where.push('app.position_id = ?');
      params.push(Number(query.positionId));
    }

    if (query.status && String(query.status).trim() && query.status !== 'All') {
      const statusStr = String(query.status);
      if (statusStr === 'Pending Screening') {
        where.push("app.status IN ('New', 'HR Screening')");
      } else {
        where.push('app.status = ?');
        params.push(statusStr);
      }
    }

    if (query.location && String(query.location).trim()) {
      const loc = `%${String(query.location).trim()}%`;
      where.push('(c.city LIKE ? OR c.state LIKE ? OR c.pin_code LIKE ?)');
      params.push(loc, loc, loc);
    }

    if (query.noticePeriod && String(query.noticePeriod).trim() && query.noticePeriod !== 'All') {
      where.push('c.notice_period = ?');
      params.push(String(query.noticePeriod));
    }

    if (query.minExp !== undefined && query.minExp !== '') {
      where.push('(c.total_experience_years + c.total_experience_months / 12.0) >= ?');
      params.push(Number(query.minExp));
    }

    if (query.maxExp !== undefined && query.maxExp !== '') {
      where.push('(c.total_experience_years + c.total_experience_months / 12.0) <= ?');
      params.push(Number(query.maxExp));
    }

    if (query.minSalary !== undefined && query.minSalary !== '') {
      where.push('c.expected_monthly_salary_inr >= ?');
      params.push(Number(query.minSalary));
    }

    if (query.maxSalary !== undefined && query.maxSalary !== '') {
      where.push('c.expected_monthly_salary_inr <= ?');
      params.push(Number(query.maxSalary));
    }

    if (query.dateFrom && String(query.dateFrom).trim()) {
      where.push('substr(app.submitted_at, 1, 10) >= ?');
      params.push(String(query.dateFrom).trim().slice(0, 10));
    }

    if (query.dateTo && String(query.dateTo).trim()) {
      where.push('substr(app.submitted_at, 1, 10) <= ?');
      params.push(String(query.dateTo).trim().slice(0, 10));
    }

    if (query.period === 'this_month') {
      const ym = new Date().toISOString().slice(0, 7);
      where.push('substr(app.submitted_at, 1, 7) = ?');
      params.push(ym);
    } else if (query.period === 'today') {
      const today = new Date().toISOString().slice(0, 10);
      where.push('substr(app.submitted_at, 1, 10) = ?');
      params.push(today);
    }

    const sortColumns: Record<string, string> = {
      fullName: 'c.full_name',
      positionTitle: 'p.title',
      location: 'c.city',
      experience: '(c.total_experience_years * 12 + c.total_experience_months)',
      currentSalary: 'COALESCE(c.current_monthly_salary_inr, 0)',
      expectedSalary: 'COALESCE(c.expected_monthly_salary_inr, 0)',
      noticePeriod: 'c.notice_period',
      status: 'app.status',
      submittedAt: 'app.submitted_at',
    };
    const sortBy = sortColumns[String(query.sortBy || 'submittedAt')] || 'app.submitted_at';
    const sortDir = String(query.sortDir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';

    const sql = `
      SELECT
        c.id, c.candidate_code, app.id AS application_id, c.full_name,
        app.position_id, p.title AS position_title, p.department,
        c.city, c.state, c.pin_code, c.contact_number, c.email,
        c.total_experience_years, c.total_experience_months,
        c.current_monthly_salary_inr, c.expected_monthly_salary_inr,
        c.notice_period, c.custom_notice_period, app.status,
        c.is_draft, c.is_archived, c.source, c.portfolio_link,
        app.submitted_at,
        COALESCE(u.full_name, 'Candidate Self-Submission') AS created_by_name,
        (SELECT status FROM resume_ai_analyses WHERE candidate_id = c.id ORDER BY id DESC LIMIT 1) AS ai_status,
        (SELECT COUNT(*) FROM candidate_documents WHERE candidate_id = c.id AND doc_type = 'resume') AS resume_count,
        (SELECT COUNT(*) FROM candidate_documents WHERE candidate_id = c.id AND doc_type = 'portfolio') AS portfolio_count
      FROM candidates c
      JOIN applications app ON app.candidate_id = c.id
      JOIN job_positions p ON p.id = app.position_id
      LEFT JOIN hr_users u ON u.id = c.created_by_user_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${sortBy} ${sortDir}, c.id DESC
    `;

    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      candidateCode: String(r.candidate_code),
      applicationId: Number(r.application_id),
      fullName: String(r.full_name),
      positionId: Number(r.position_id),
      positionTitle: String(r.position_title),
      department: String(r.department),
      city: String(r.city),
      state: String(r.state),
      pinCode: String(r.pin_code),
      contactNumber: String(r.contact_number),
      email: String(r.email),
      totalExperienceYears: Number(r.total_experience_years),
      totalExperienceMonths: Number(r.total_experience_months),
      currentMonthlySalaryInr:
        r.current_monthly_salary_inr !== null ? Number(r.current_monthly_salary_inr) : null,
      expectedMonthlySalaryInr:
        r.expected_monthly_salary_inr !== null ? Number(r.expected_monthly_salary_inr) : null,
      noticePeriod: String(r.notice_period),
      customNoticePeriod: (r.custom_notice_period as string) || null,
      status: r.status as ApplicationStatus,
      isDraft: Boolean(r.is_draft),
      isArchived: Boolean(r.is_archived),
      source: r.source as 'hr_entry' | 'self_submission',
      aiStatus: (r.ai_status as CandidateListItem['aiStatus']) || null,
      hasResume: Number(r.resume_count || 0) > 0,
      portfolioCount: Number(r.portfolio_count || 0),
      portfolioLink: String(r.portfolio_link || ''),
      submittedAt: String(r.submitted_at),
      createdByName: String(r.created_by_name),
    }));
  }

  const loginRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: options.loginRateLimitMax ?? 20,
    message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
  });

  const publicApplyRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: options.publicApplyRateLimitMax ?? 10,
    message: 'Too many applications submitted from this network. Please try again later.',
  });

  // ==================== HEALTH CHECK ====================
  app.get('/api/health', (_req, res) => {
    try {
      const dbOk = db.prepare('SELECT 1 AS ok').get() as { ok: number };
      res.json({
        status: 'ok',
        service: 'INGRAIN iResume',
        database: dbOk.ok === 1 ? 'connected' : 'error',
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(503).json({
        status: 'error',
        error: err instanceof Error ? err.message : 'Health check failed',
      });
    }
  });

  // ==================== AUTHENTICATION & INITIAL SETUP ====================
  app.get('/api/auth/setup-status', (_req, res) => {
    const row = db.prepare('SELECT COUNT(*) AS cnt FROM hr_users').get() as { cnt: number };
    res.json({ needsInitialSetup: row.cnt === 0 });
  });

  app.post('/api/auth/setup-admin', loginRateLimiter, (req, res) => {
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM hr_users').get() as { cnt: number };
    if (countRow.cnt > 0) {
      res.status(403).json({
        error: 'Initial administrator setup has already been completed. Please sign in.',
      });
      return;
    }

    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (fullName.length < 2) {
      res.status(400).json({ error: 'Administrator full name is required.' });
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Enter a valid work email address.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO hr_users (full_name, email, password_hash, role, is_active, created_at, updated_at)
         VALUES (?, ?, ?, 'admin', 1, ?, ?)`
      )
      .run(fullName, email, hashPassword(password), now, now);

    const authUser = {
      id: Number(info.lastInsertRowid),
      fullName,
      email,
      role: 'admin' as const,
    };
    const token = signAuthToken(authUser, options.jwtSecret);

    const isHttps =
      req.secure ||
      req.headers['x-forwarded-proto'] === 'https' ||
      Boolean(options.cookieSecure);

    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
      maxAge: 12 * 60 * 60 * 1000,
    });

    logAudit(db, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'INITIAL_ADMIN_SETUP',
      entityType: 'hr_user',
      entityId: authUser.id,
      details: { email: authUser.email },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ user: authUser, token });
  });

  app.post('/api/auth/login', loginRateLimiter, (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = db
      .prepare(
        'SELECT id, full_name, email, password_hash, role, is_active FROM hr_users WHERE email = ?'
      )
      .get(email) as
      | {
          id: number;
          full_name: string;
          email: string;
          password_hash: string;
          role: 'admin' | 'hr_user';
          is_active: number;
        }
      | undefined;

    if (!user || !verifyPassword(password, user.password_hash)) {
      res.status(401).json({ error: 'Invalid email address or password.' });
      return;
    }

    if (!user.is_active) {
      res.status(403).json({
        error: 'This HR account has been deactivated. Contact the INGRAIN Administrator.',
      });
      return;
    }

    const authUser = {
      id: user.id,
      fullName: user.full_name,
      email: user.email,
      role: user.role,
    };
    const token = signAuthToken(authUser, options.jwtSecret);

    const isHttps =
      req.secure ||
      req.headers['x-forwarded-proto'] === 'https' ||
      Boolean(options.cookieSecure);

    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
      maxAge: 12 * 60 * 60 * 1000,
    });

    logAudit(db, {
      userId: authUser.id,
      userName: authUser.fullName,
      userRole: authUser.role,
      action: 'USER_LOGIN',
      entityType: 'hr_user',
      entityId: authUser.id,
      ipAddress: getClientIp(req),
    });

    res.json({ user: authUser, token });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    const isHttps =
      req.secure ||
      req.headers['x-forwarded-proto'] === 'https' ||
      Boolean(options.cookieSecure);
    logAudit(db, {
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: 'USER_LOGOUT',
      entityType: 'hr_user',
      entityId: req.user!.id,
      ipAddress: getClientIp(req),
    });
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: isHttps ? 'none' : 'lax',
      secure: isHttps,
    });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  app.get('/api/auth/session', optionalAuth, (req, res) => {
    res.json({ user: req.user || null });
  });

  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }

    const row = db
      .prepare('SELECT password_hash FROM hr_users WHERE id = ?')
      .get(req.user!.id) as { password_hash: string } | undefined;

    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }

    db.prepare('UPDATE hr_users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      new Date().toISOString(),
      req.user!.id
    );

    logAudit(db, {
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: 'PASSWORD_CHANGED',
      entityType: 'hr_user',
      entityId: req.user!.id,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  // ==================== PUBLIC CANDIDATE SELF-SUBMISSION ====================
  app.get('/api/public/positions', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, title, department, min_experience_years, max_experience_years, description, display_order
         FROM job_positions WHERE is_active = 1 ORDER BY display_order ASC, id ASC`
      )
      .all() as Record<string, unknown>[];

    res.json({
      positions: rows.map((r) => ({
        id: Number(r.id),
        title: String(r.title),
        department: String(r.department),
        minExperienceYears: Number(r.min_experience_years),
        maxExperienceYears: r.max_experience_years !== null ? Number(r.max_experience_years) : null,
        description: String(r.description),
        displayOrder: Number(r.display_order ?? 1000),
      })),
    });
  });

  const candidateUploadFields = upload.fields([
    { name: 'resume', maxCount: 1 },
    { name: 'portfolios', maxCount: 5 },
  ]);

  async function handleCandidateRegistration(
    req: Request,
    res: Response,
    source: 'hr_entry' | 'self_submission'
  ) {
    const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const resumeFile = files.resume?.[0];
    const portfolioFiles = files.portfolios || [];
    const isDraft = source === 'hr_entry' && (req.body.isDraft === 'true' || req.body.isDraft === true);

    const payload = {
      fullName: String(req.body.fullName || '').trim(),
      positionId: Number(req.body.positionId || 0),
      city: String(req.body.city || '').trim(),
      state: String(req.body.state || '').trim(),
      pinCode: String(req.body.pinCode || '').trim(),
      contactNumber: String(req.body.contactNumber || '').trim(),
      email: String(req.body.email || '').trim().toLowerCase(),
      totalExperienceYears: Number(req.body.totalExperienceYears || 0),
      totalExperienceMonths: Number(req.body.totalExperienceMonths || 0),
      currentMonthlySalaryInr:
        req.body.currentMonthlySalaryInr !== undefined &&
        String(req.body.currentMonthlySalaryInr).trim() !== ''
          ? Number(req.body.currentMonthlySalaryInr)
          : null,
      expectedMonthlySalaryInr:
        req.body.expectedMonthlySalaryInr !== undefined &&
        String(req.body.expectedMonthlySalaryInr).trim() !== ''
          ? Number(req.body.expectedMonthlySalaryInr)
          : null,
      noticePeriod: String(req.body.noticePeriod || '30 Days'),
      customNoticePeriod: String(req.body.customNoticePeriod || '').trim(),
      portfolioLink: String(req.body.portfolioLink || '').trim(),
      additionalNotes: String(req.body.additionalNotes || '').trim(),
      consentGiven: req.body.consentGiven === 'true' || req.body.consentGiven === true,
      isDraft,
    };

    const validation = validateCandidatePayload(payload);
    if (!isDraft && !resumeFile) {
      validation.valid = false;
      validation.errors.resume = 'Resume file (PDF or DOCX) is mandatory.';
    }

    if (!validation.valid) {
      res.status(400).json({ error: 'Please fix the highlighted fields.', errors: validation.errors });
      return;
    }

    // Ensure position exists (for draft, fall back to first active position if not selected)
    let positionId = payload.positionId;
    if (isDraft && (!positionId || positionId <= 0)) {
      const firstPos = db
        .prepare('SELECT id FROM job_positions ORDER BY is_active DESC, display_order ASC, id ASC LIMIT 1')
        .get() as { id: number } | undefined;
      positionId = firstPos?.id || 1;
    }
    const position = db
      .prepare('SELECT id, title, is_active FROM job_positions WHERE id = ?')
      .get(positionId) as { id: number; title: string; is_active: number } | undefined;
    if (!position) {
      res.status(400).json({ error: 'Selected job position was not found.' });
      return;
    }
    if (source === 'self_submission' && !position.is_active) {
      res.status(400).json({ error: 'Selected job position is currently inactive.' });
      return;
    }

    // Pre-validate uploaded files before creating DB records
    if (resumeFile) {
      const ext = path.extname(resumeFile.originalname).toLowerCase().replace(/^\./, '');
      if (!RESUME_ALLOWED_EXTS.has(ext)) {
        res.status(400).json({ error: 'Resume must be a PDF or DOCX file.' });
        return;
      }
      const check = validateFileMagicBytes(resumeFile.buffer, ext);
      if (!check.valid) {
        res.status(400).json({ error: check.reason || 'Invalid resume file content.' });
        return;
      }
    }

    for (const pf of portfolioFiles) {
      const ext = path.extname(pf.originalname).toLowerCase().replace(/^\./, '');
      if (!PORTFOLIO_ALLOWED_EXTS.has(ext)) {
        res
          .status(400)
          .json({ error: `Portfolio file "${pf.originalname}" must be PDF, DOCX, PPTX, JPG, or PNG.` });
        return;
      }
      const check = validateFileMagicBytes(pf.buffer, ext);
      if (!check.valid) {
        res.status(400).json({ error: `${pf.originalname}: ${check.reason}` });
        return;
      }
    }

    // Duplicate check (warn without overwriting — HR can explicitly acknowledge, self-submission records normally with duplicate flag in audit)
    const existingRows = db
      .prepare(
        `SELECT c.id AS candidateId, c.candidate_code AS candidateCode, c.full_name AS fullName,
                c.normalized_mobile AS normalizedMobile, c.contact_number AS contactNumber,
                c.email, c.city, p.title AS positionTitle, app.status
         FROM candidates c
         JOIN applications app ON app.candidate_id = c.id
         JOIN job_positions p ON p.id = app.position_id
         WHERE c.is_archived = 0`
      )
      .all() as {
      candidateId: number;
      candidateCode: string;
      fullName: string;
      normalizedMobile: string | null;
      contactNumber: string;
      email: string;
      city: string;
      positionTitle: string;
      status: ApplicationStatus;
    }[];

    const duplicates = findDuplicateMatches(
      {
        fullName: payload.fullName,
        contactNumber: payload.contactNumber,
        email: payload.email,
        city: payload.city,
      },
      existingRows
    );

    const allowDuplicate = req.body.allowDuplicate === 'true' || req.body.allowDuplicate === true;
    if (source === 'hr_entry' && !isDraft && duplicates.length > 0 && !allowDuplicate) {
      res.status(409).json({
        error: 'Possible duplicate candidate detected in iResume.',
        code: 'DUPLICATE_CANDIDATE',
        duplicates,
      });
      return;
    }

    const now = new Date().toISOString();
    const candidateCode = generateNextCandidateCode(db);
    const normMobile = normalizeIndianMobile(payload.contactNumber);
    const actorId = req.user?.id ?? null;
    const actorName = req.user?.fullName ?? 'Candidate Self-Submission';
    const actorRole = req.user?.role ?? 'candidate';

    const tx = db.transaction(() => {
      const candInfo = db
        .prepare(
          `INSERT INTO candidates (
            candidate_code, full_name, normalized_mobile, contact_number, email,
            city, state, pin_code, total_experience_years, total_experience_months,
            current_monthly_salary_inr, expected_monthly_salary_inr,
            notice_period, custom_notice_period, portfolio_link, additional_notes,
            consent_given, consent_timestamp, source, is_draft, is_archived,
            created_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
        )
        .run(
          candidateCode,
          payload.fullName,
          normMobile,
          payload.contactNumber,
          payload.email,
          payload.city,
          payload.state,
          payload.pinCode,
          payload.totalExperienceYears,
          payload.totalExperienceMonths,
          payload.currentMonthlySalaryInr,
          payload.expectedMonthlySalaryInr,
          payload.noticePeriod,
          payload.noticePeriod === 'Other' ? payload.customNoticePeriod : null,
          payload.portfolioLink,
          payload.additionalNotes,
          payload.consentGiven ? 1 : 0,
          payload.consentGiven ? now : null,
          source,
          isDraft ? 1 : 0,
          actorId,
          now,
          now
        );
      const candidateId = Number(candInfo.lastInsertRowid);

      const appInfo = db
        .prepare(
          `INSERT INTO applications (
            candidate_id, position_id, status, internal_hr_remarks, submitted_at, updated_at
          ) VALUES (?, ?, 'New', '', ?, ?)`
        )
        .run(candidateId, positionId, now, now);
      const applicationId = Number(appInfo.lastInsertRowid);

      db.prepare(
        `INSERT INTO candidate_status_history (
          candidate_id, application_id, previous_status, new_status,
          changed_by_user_id, changed_by_name, remarks, changed_at
        ) VALUES (?, ?, NULL, 'New', ?, ?, ?, ?)`
      ).run(
        candidateId,
        applicationId,
        actorId,
        actorName,
        isDraft
          ? 'Saved as draft'
          : source === 'self_submission'
          ? 'Submitted via Candidate Self-Submission Portal'
          : 'Application registered by HR',
        now
      );

      logAudit(db, {
        userId: actorId,
        userName: actorName,
        userRole: actorRole,
        action: isDraft ? 'CANDIDATE_DRAFT_SAVED' : 'CANDIDATE_CREATED',
        entityType: 'candidate',
        entityId: candidateId,
        details: {
          candidateCode,
          positionTitle: position.title,
          source,
          duplicateWarningCount: duplicates.length,
        },
        ipAddress: getClientIp(req),
      });

      return { candidateId, applicationId };
    });

    const { candidateId, applicationId } = tx();

    let analysisId: number | null = null;
    if (resumeFile) {
      const saved = await saveUploadedDocument({
        candidateId,
        file: resumeFile,
        docType: 'resume',
        uploadedByUserId: actorId,
      });

      const autoAi =
        aiWorker.isOllamaEnabled() && aiWorker.getSetting('AUTO_AI_ON_UPLOAD', 'true') === 'true';
      if (!isDraft && autoAi) {
        analysisId = aiWorker.enqueueAnalysis({
          candidateId,
          applicationId,
          documentId: saved.documentId,
          extractionStatus: saved.extractionStatus,
          extractionReason: saved.extractionReason,
        });
      }
    }

    for (const pf of portfolioFiles) {
      await saveUploadedDocument({
        candidateId,
        file: pf,
        docType: 'portfolio',
        uploadedByUserId: actorId,
      });
    }

    const responsePayload: Record<string, unknown> = {
      message: isDraft
        ? 'Candidate draft saved to INGRAIN Resume Management System.'
        : 'Candidate successfully added to INGRAIN Resume Management System.',
      candidateCode,
      submittedAt: now,
    };

    if (source === 'hr_entry') {
      responsePayload.candidateId = candidateId;
      responsePayload.applicationId = applicationId;
      responsePayload.analysisId = analysisId;
      responsePayload.duplicates = duplicates;
    }

    res.status(201).json(responsePayload);
  }

  app.post('/api/public/apply', publicApplyRateLimiter, candidateUploadFields, (req, res, next) => {
    // Honeypot spam protection: reject automated bots that populate hidden trap fields
    const honeypot = String(req.body?.companyWebsite || req.body?.hpWebsite || '').trim();
    if (honeypot.length > 0) {
      res.status(400).json({ error: 'Submission rejected by automated spam protection.' });
      return;
    }
    handleCandidateRegistration(req, res, 'self_submission').catch(next);
  });

  // ==================== DASHBOARD ====================
  app.get('/api/dashboard/summary', requireAuth, (_req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const thisMonth = new Date().toISOString().slice(0, 7);

    const allRows = db
      .prepare(
        `SELECT c.id, c.total_experience_years, c.total_experience_months, c.notice_period, c.custom_notice_period,
                app.status, app.submitted_at, p.title AS position_title
         FROM candidates c
         JOIN applications app ON app.candidate_id = c.id
         JOIN job_positions p ON p.id = app.position_id
         WHERE c.is_archived = 0 AND c.is_draft = 0`
      )
      .all() as {
      id: number;
      total_experience_years: number;
      total_experience_months: number;
      notice_period: string;
      custom_notice_period: string | null;
      status: ApplicationStatus;
      submitted_at: string;
      position_title: string;
    }[];

    const counts = {
      totalCandidates: allRows.length,
      applicationsThisMonth: 0,
      newToday: 0,
      pendingScreening: 0,
      shortlisted: 0,
      interviewsScheduled: 0,
      selected: 0,
      hired: 0,
    };

    const monthMap = new Map<string, number>();
    const posMap = new Map<string, number>();
    const statusMap = new Map<string, number>();
    const expMap = new Map<string, number>([
      ['0–1 yr', 0],
      ['1–3 yrs', 0],
      ['3–5 yrs', 0],
      ['5–8 yrs', 0],
      ['8+ yrs', 0],
    ]);
    const noticeMap = new Map<string, number>();

    for (const r of allRows) {
      const subDate = r.submitted_at.slice(0, 10);
      const subMonth = r.submitted_at.slice(0, 7);
      if (subMonth === thisMonth) counts.applicationsThisMonth += 1;
      if (subDate === today) counts.newToday += 1;
      if (r.status === 'New' || r.status === 'HR Screening') counts.pendingScreening += 1;
      if (r.status === 'Shortlisted') counts.shortlisted += 1;
      if (r.status === 'Interview Scheduled') counts.interviewsScheduled += 1;
      if (r.status === 'Selected') counts.selected += 1;
      if (r.status === 'Hired') counts.hired += 1;

      monthMap.set(subMonth, (monthMap.get(subMonth) || 0) + 1);
      posMap.set(r.position_title, (posMap.get(r.position_title) || 0) + 1);
      statusMap.set(r.status, (statusMap.get(r.status) || 0) + 1);
      const expBucket = getExperienceBucket(r.total_experience_years, r.total_experience_months);
      expMap.set(expBucket, (expMap.get(expBucket) || 0) + 1);
      const np = displayNoticePeriod(r.notice_period, r.custom_notice_period);
      noticeMap.set(np, (noticeMap.get(np) || 0) + 1);
    }

    const upcomingRows = db
      .prepare(
        `SELECT i.id, i.candidate_id, i.application_id, i.interview_type, i.scheduled_at,
                i.interviewer_name, i.remarks, i.feedback, i.outcome, i.is_followup,
                i.created_at, i.updated_at,
                c.full_name AS candidate_name, c.candidate_code,
                p.title AS position_title,
                COALESCE(u.full_name, 'HR') AS created_by_name
         FROM interviews i
         JOIN candidates c ON c.id = i.candidate_id
         JOIN applications app ON app.id = i.application_id
         JOIN job_positions p ON p.id = app.position_id
         LEFT JOIN hr_users u ON u.id = i.created_by_user_id
         WHERE i.outcome IN ('Scheduled', 'Rescheduled') AND c.is_archived = 0
         ORDER BY i.scheduled_at ASC
         LIMIT 12`
      )
      .all() as Record<string, unknown>[];

    const summary: DashboardSummary = {
      counts,
      charts: {
        monthlyApplications: Array.from(monthMap.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .slice(-6)
          .map(([month, count]) => ({ month, count })),
        byPosition: Array.from(posMap.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8)
          .map(([position, count]) => ({ position, count })),
        byStatus: APPLICATION_STATUSES.map((status) => ({
          status,
          count: statusMap.get(status) || 0,
        })).filter((s) => s.count > 0),
        byExperience: Array.from(expMap.entries()).map(([range, count]) => ({ range, count })),
        byNoticePeriod: Array.from(noticeMap.entries())
          .sort((a, b) => b[1] - a[1])
          .map(([noticePeriod, count]) => ({ noticePeriod, count })),
      },
      upcomingInterviews: upcomingRows.map((r) => ({
        id: Number(r.id),
        candidateId: Number(r.candidate_id),
        applicationId: Number(r.application_id),
        candidateName: String(r.candidate_name),
        candidateCode: String(r.candidate_code),
        positionTitle: String(r.position_title),
        interviewType: r.interview_type as InterviewRecord['interviewType'],
        scheduledAt: String(r.scheduled_at),
        interviewerName: String(r.interviewer_name),
        remarks: String(r.remarks || ''),
        feedback: String(r.feedback || ''),
        outcome: r.outcome as InterviewRecord['outcome'],
        isFollowup: Boolean(r.is_followup),
        createdByName: String(r.created_by_name),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      })),
    };

    res.json(summary);
  });

  // ==================== JOB POSITIONS ====================
  const normalizePositionTitle = (raw: unknown) =>
    String(raw || '')
      .trim()
      .replace(/\s+/g, ' ');

  app.get('/api/positions', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT p.*,
          (SELECT COUNT(*) FROM applications a JOIN candidates c ON c.id = a.candidate_id
           WHERE a.position_id = p.id AND c.is_archived = 0 AND c.is_draft = 0) AS candidate_count
         FROM job_positions p
         ORDER BY p.is_active DESC, p.display_order ASC, p.id ASC`
      )
      .all() as Record<string, unknown>[];

    const positions: JobPosition[] = rows.map((r) => ({
      id: Number(r.id),
      title: String(r.title),
      department: String(r.department),
      minExperienceYears: Number(r.min_experience_years),
      maxExperienceYears: r.max_experience_years !== null ? Number(r.max_experience_years) : null,
      description: String(r.description),
      mandatorySkills: parseJsonSafe<string[]>(r.mandatory_skills as string, []),
      preferredSkills: parseJsonSafe<string[]>(r.preferred_skills as string, []),
      isActive: Boolean(r.is_active),
      displayOrder: Number(r.display_order ?? 1000),
      candidateCount: Number(r.candidate_count || 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));

    res.json({ positions });
  });

  app.post('/api/positions', requireAuth, (req, res) => {
    const title = normalizePositionTitle(req.body?.title);
    const department = String(req.body?.department || 'Architecture').trim();
    const minExperienceYears = Number(req.body?.minExperienceYears ?? 0);
    const maxExperienceYears =
      req.body?.maxExperienceYears !== undefined &&
      req.body?.maxExperienceYears !== null &&
      String(req.body.maxExperienceYears).trim() !== ''
        ? Number(req.body.maxExperienceYears)
        : null;
    const description = String(req.body?.description || '').trim();
    const mandatorySkills = Array.isArray(req.body?.mandatorySkills)
      ? req.body.mandatorySkills.map((s: unknown) => String(s).trim()).filter(Boolean)
      : [];
    const preferredSkills = Array.isArray(req.body?.preferredSkills)
      ? req.body.preferredSkills.map((s: unknown) => String(s).trim()).filter(Boolean)
      : [];

    if (!title || title.length < 2) {
      res.status(400).json({ error: 'Job position title is required.' });
      return;
    }

    const duplicate = db
      .prepare('SELECT id FROM job_positions WHERE LOWER(TRIM(title)) = LOWER(?)')
      .get(title);
    if (duplicate) {
      res.status(409).json({ error: 'A job position with this title already exists.' });
      return;
    }

    const nextOrderRow = db
      .prepare(
        'SELECT COALESCE(MAX(display_order), 16) + 1 AS next_order FROM job_positions WHERE display_order < 1000'
      )
      .get() as { next_order: number };
    const displayOrder = Number(nextOrderRow?.next_order || 17);

    const now = new Date().toISOString();
    try {
      const info = db
        .prepare(
          `INSERT INTO job_positions (
            title, department, min_experience_years, max_experience_years,
            description, mandatory_skills, preferred_skills, is_active, display_order, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
        .run(
          title,
          department || 'Architecture',
          Number.isNaN(minExperienceYears) ? 0 : minExperienceYears,
          maxExperienceYears,
          description,
          JSON.stringify(mandatorySkills),
          JSON.stringify(preferredSkills),
          displayOrder,
          now,
          now
        );

      const id = Number(info.lastInsertRowid);
      logAudit(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: 'POSITION_CREATED',
        entityType: 'job_position',
        entityId: id,
        details: { title, department },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        position: {
          id,
          title,
          department: department || 'Architecture',
          minExperienceYears: Number.isNaN(minExperienceYears) ? 0 : minExperienceYears,
          maxExperienceYears,
          description,
          mandatorySkills,
          preferredSkills,
          isActive: true,
          displayOrder,
          candidateCount: 0,
          createdAt: now,
          updatedAt: now,
        },
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('UNIQUE')) {
        res.status(409).json({ error: 'A job position with this title already exists.' });
        return;
      }
      throw err;
    }
  });

  app.put('/api/positions/:id', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id FROM job_positions WHERE id = ?').get(id);
    if (!existing) {
      res.status(404).json({ error: 'Job position not found.' });
      return;
    }

    const title = normalizePositionTitle(req.body?.title);
    if (!title || title.length < 2) {
      res.status(400).json({ error: 'Job position title is required.' });
      return;
    }

    const duplicate = db
      .prepare('SELECT id FROM job_positions WHERE LOWER(TRIM(title)) = LOWER(?) AND id != ?')
      .get(title, id);
    if (duplicate) {
      res.status(409).json({ error: 'Another job position already uses this title.' });
      return;
    }

    const department = String(req.body?.department || 'Architecture').trim();
    const minExperienceYears = Number(req.body?.minExperienceYears ?? 0);
    const maxExperienceYears =
      req.body?.maxExperienceYears !== undefined &&
      req.body?.maxExperienceYears !== null &&
      String(req.body.maxExperienceYears).trim() !== ''
        ? Number(req.body.maxExperienceYears)
        : null;
    const description = String(req.body?.description || '').trim();
    const mandatorySkills = Array.isArray(req.body?.mandatorySkills)
      ? req.body.mandatorySkills.map((s: unknown) => String(s).trim()).filter(Boolean)
      : [];
    const preferredSkills = Array.isArray(req.body?.preferredSkills)
      ? req.body.preferredSkills.map((s: unknown) => String(s).trim()).filter(Boolean)
      : [];
    const isActive = req.body?.isActive === false ? 0 : 1;
    const now = new Date().toISOString();

    try {
      db.prepare(
        `UPDATE job_positions
         SET title = ?, department = ?, min_experience_years = ?, max_experience_years = ?,
             description = ?, mandatory_skills = ?, preferred_skills = ?, is_active = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        title,
        department,
        minExperienceYears,
        maxExperienceYears,
        description,
        JSON.stringify(mandatorySkills),
        JSON.stringify(preferredSkills),
        isActive,
        now,
        id
      );

      logAudit(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: 'POSITION_UPDATED',
        entityType: 'job_position',
        entityId: id,
        details: { title, department, isActive: Boolean(isActive) },
        ipAddress: getClientIp(req),
      });

      res.json({ ok: true });
    } catch (err) {
      if (err instanceof Error && err.message.includes('UNIQUE')) {
        res.status(409).json({ error: 'Another job position already uses this title.' });
        return;
      }
      throw err;
    }
  });

  app.patch('/api/positions/:id/toggle', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const row = db
      .prepare('SELECT id, title, is_active FROM job_positions WHERE id = ?')
      .get(id) as { id: number; title: string; is_active: number } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Job position not found.' });
      return;
    }
    const nextState = row.is_active ? 0 : 1;
    db.prepare('UPDATE job_positions SET is_active = ?, updated_at = ? WHERE id = ?').run(
      nextState,
      new Date().toISOString(),
      id
    );
    logAudit(db, {
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: nextState ? 'POSITION_ACTIVATED' : 'POSITION_DEACTIVATED',
      entityType: 'job_position',
      entityId: id,
      details: { title: row.title },
      ipAddress: getClientIp(req),
    });
    res.json({ isActive: Boolean(nextState) });
  });

  // ==================== CANDIDATES ====================
  app.post('/api/candidates/check-duplicate', requireAuth, (req, res) => {
    const existingRows = db
      .prepare(
        `SELECT c.id AS candidateId, c.candidate_code AS candidateCode, c.full_name AS fullName,
                c.normalized_mobile AS normalizedMobile, c.contact_number AS contactNumber,
                c.email, c.city, p.title AS positionTitle, app.status
         FROM candidates c
         JOIN applications app ON app.candidate_id = c.id
         JOIN job_positions p ON p.id = app.position_id
         WHERE c.is_archived = 0`
      )
      .all() as {
      candidateId: number;
      candidateCode: string;
      fullName: string;
      normalizedMobile: string | null;
      contactNumber: string;
      email: string;
      city: string;
      positionTitle: string;
      status: ApplicationStatus;
    }[];

    const duplicates = findDuplicateMatches(
      {
        fullName: String(req.body?.fullName || ''),
        contactNumber: String(req.body?.contactNumber || ''),
        email: String(req.body?.email || ''),
        city: String(req.body?.city || ''),
      },
      existingRows
    );
    res.json({ duplicates });
  });

  app.get('/api/candidates', requireAuth, (req, res) => {
    const all = queryFilteredCandidates(req.query as Record<string, unknown>);
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(5, Number(req.query.pageSize || 15)));
    const total = all.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const offset = (page - 1) * pageSize;
    const items = all.slice(offset, offset + pageSize);

    res.json({
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages,
      },
    });
  });

  app.post('/api/candidates', requireAuth, candidateUploadFields, (req, res, next) => {
    handleCandidateRegistration(req, res, 'hr_entry').catch(next);
  });

  app.get('/api/candidates/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const r = db
      .prepare(
        `SELECT c.*, app.id AS application_id, app.position_id, app.status,
                app.internal_hr_remarks, app.submitted_at,
                p.title AS position_title, p.department,
                COALESCE(u.full_name, 'Candidate Self-Submission') AS created_by_name
         FROM candidates c
         JOIN applications app ON app.candidate_id = c.id
         JOIN job_positions p ON p.id = app.position_id
         LEFT JOIN hr_users u ON u.id = c.created_by_user_id
         WHERE c.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;

    if (!r) {
      res.status(404).json({ error: 'Candidate profile not found.' });
      return;
    }

    const docs = db
      .prepare(
        `SELECT id, candidate_id, doc_type, original_filename, mime_type, size_bytes, extraction_status, uploaded_at
         FROM candidate_documents WHERE candidate_id = ? ORDER BY uploaded_at DESC`
      )
      .all(id) as Record<string, unknown>[];

    const latestAnalysisRow = db
      .prepare(`SELECT * FROM resume_ai_analyses WHERE candidate_id = ? ORDER BY id DESC LIMIT 1`)
      .get(id) as Record<string, unknown> | undefined;

    const interviewRows = db
      .prepare(
        `SELECT i.*, COALESCE(u.full_name, 'HR') AS created_by_name
         FROM interviews i
         LEFT JOIN hr_users u ON u.id = i.created_by_user_id
         WHERE i.candidate_id = ?
         ORDER BY i.scheduled_at DESC`
      )
      .all(id) as Record<string, unknown>[];

    const historyRows = db
      .prepare(
        `SELECT * FROM candidate_status_history WHERE candidate_id = ? ORDER BY changed_at DESC, id DESC`
      )
      .all(id) as Record<string, unknown>[];

    const activityRows = db
      .prepare(
        `SELECT * FROM audit_logs
         WHERE (entity_type = 'candidate' AND entity_id = ?)
            OR (entity_type IN ('interview', 'document', 'ai_analysis') AND details_json LIKE ?)
         ORDER BY created_at DESC LIMIT 40`
      )
      .all(String(id), `%"candidateId":${id}%`) as Record<string, unknown>[];

    const mappedDocs: CandidateDocument[] = docs.map((d) => ({
      id: Number(d.id),
      candidateId: Number(d.candidate_id),
      docType: d.doc_type as 'resume' | 'portfolio',
      originalFilename: String(d.original_filename),
      mimeType: String(d.mime_type),
      sizeBytes: Number(d.size_bytes),
      extractionStatus: d.extraction_status as CandidateDocument['extractionStatus'],
      uploadedAt: String(d.uploaded_at),
    }));

    const detail: CandidateDetail = {
      id: Number(r.id),
      candidateCode: String(r.candidate_code),
      applicationId: Number(r.application_id),
      fullName: String(r.full_name),
      positionId: Number(r.position_id),
      positionTitle: String(r.position_title),
      department: String(r.department),
      city: String(r.city),
      state: String(r.state),
      pinCode: String(r.pin_code),
      contactNumber: String(r.contact_number),
      email: String(r.email),
      totalExperienceYears: Number(r.total_experience_years),
      totalExperienceMonths: Number(r.total_experience_months),
      currentMonthlySalaryInr:
        r.current_monthly_salary_inr !== null ? Number(r.current_monthly_salary_inr) : null,
      expectedMonthlySalaryInr:
        r.expected_monthly_salary_inr !== null ? Number(r.expected_monthly_salary_inr) : null,
      noticePeriod: String(r.notice_period),
      customNoticePeriod: (r.custom_notice_period as string) || null,
      status: r.status as ApplicationStatus,
      isDraft: Boolean(r.is_draft),
      isArchived: Boolean(r.is_archived),
      source: r.source as 'hr_entry' | 'self_submission',
      aiStatus: latestAnalysisRow
        ? (latestAnalysisRow.status as CandidateDetail['aiStatus'])
        : null,
      hasResume: mappedDocs.some((d) => d.docType === 'resume'),
      portfolioCount: mappedDocs.filter((d) => d.docType === 'portfolio').length,
      portfolioLink: String(r.portfolio_link || ''),
      submittedAt: String(r.submitted_at),
      createdByName: String(r.created_by_name),
      additionalNotes: String(r.additional_notes || ''),
      internalHrRemarks: String(r.internal_hr_remarks || ''),
      consentGiven: Boolean(r.consent_given),
      consentTimestamp: (r.consent_timestamp as string) || null,
      documents: mappedDocs,
      latestAnalysis: mapAnalysisRow(latestAnalysisRow),
      interviews: interviewRows.map((i) => ({
        id: Number(i.id),
        candidateId: Number(i.candidate_id),
        applicationId: Number(i.application_id),
        interviewType: i.interview_type as InterviewRecord['interviewType'],
        scheduledAt: String(i.scheduled_at),
        interviewerName: String(i.interviewer_name),
        remarks: String(i.remarks || ''),
        feedback: String(i.feedback || ''),
        outcome: i.outcome as InterviewRecord['outcome'],
        isFollowup: Boolean(i.is_followup),
        createdByName: String(i.created_by_name),
        createdAt: String(i.created_at),
        updatedAt: String(i.updated_at),
      })),
      statusHistory: historyRows.map((h) => ({
        id: Number(h.id),
        candidateId: Number(h.candidate_id),
        applicationId: Number(h.application_id),
        previousStatus: (h.previous_status as string) || null,
        newStatus: h.new_status as ApplicationStatus,
        changedByUserId: h.changed_by_user_id ? Number(h.changed_by_user_id) : null,
        changedByName: String(h.changed_by_name),
        remarks: String(h.remarks || ''),
        changedAt: String(h.changed_at),
      })),
      activityHistory: activityRows.map((a) => ({
        id: Number(a.id),
        userId: a.user_id ? Number(a.user_id) : null,
        userName: String(a.user_name),
        userRole: String(a.user_role),
        action: String(a.action),
        entityType: String(a.entity_type),
        entityId: (a.entity_id as string) || null,
        details: parseJsonSafe<Record<string, unknown>>(a.details_json as string, {}),
        ipAddress: (a.ip_address as string) || null,
        createdAt: String(a.created_at),
      })),
    };

    res.json({ candidate: detail });
  });

  app.put('/api/candidates/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const existing = db
      .prepare(
        `SELECT c.id, c.consent_given, app.id AS application_id
         FROM candidates c JOIN applications app ON app.candidate_id = c.id WHERE c.id = ?`
      )
      .get(id) as { id: number; consent_given: number; application_id: number } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Candidate not found.' });
      return;
    }

    const payload = {
      fullName: String(req.body.fullName || '').trim(),
      positionId: Number(req.body.positionId || 0),
      city: String(req.body.city || '').trim(),
      state: String(req.body.state || '').trim(),
      pinCode: String(req.body.pinCode || '').trim(),
      contactNumber: String(req.body.contactNumber || '').trim(),
      email: String(req.body.email || '').trim().toLowerCase(),
      totalExperienceYears: Number(req.body.totalExperienceYears || 0),
      totalExperienceMonths: Number(req.body.totalExperienceMonths || 0),
      currentMonthlySalaryInr:
        req.body.currentMonthlySalaryInr !== undefined &&
        req.body.currentMonthlySalaryInr !== null &&
        String(req.body.currentMonthlySalaryInr).trim() !== ''
          ? Number(req.body.currentMonthlySalaryInr)
          : null,
      expectedMonthlySalaryInr:
        req.body.expectedMonthlySalaryInr !== undefined &&
        req.body.expectedMonthlySalaryInr !== null &&
        String(req.body.expectedMonthlySalaryInr).trim() !== ''
          ? Number(req.body.expectedMonthlySalaryInr)
          : null,
      noticePeriod: String(req.body.noticePeriod || '30 Days'),
      customNoticePeriod: String(req.body.customNoticePeriod || '').trim(),
      portfolioLink: String(req.body.portfolioLink || '').trim(),
      additionalNotes: String(req.body.additionalNotes || '').trim(),
      consentGiven: Boolean(existing.consent_given || req.body.consentGiven),
      isDraft: Boolean(req.body.isDraft),
    };

    const validation = validateCandidatePayload(payload);
    if (!validation.valid) {
      res.status(400).json({ error: 'Validation failed.', errors: validation.errors });
      return;
    }

    const now = new Date().toISOString();
    const normMobile = normalizeIndianMobile(payload.contactNumber);
    const internalHrRemarks =
      req.body.internalHrRemarks !== undefined ? String(req.body.internalHrRemarks) : undefined;

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE candidates
         SET full_name = ?, normalized_mobile = ?, contact_number = ?, email = ?,
             city = ?, state = ?, pin_code = ?, total_experience_years = ?, total_experience_months = ?,
             current_monthly_salary_inr = ?, expected_monthly_salary_inr = ?,
             notice_period = ?, custom_notice_period = ?, portfolio_link = ?,
             additional_notes = ?, is_draft = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        payload.fullName,
        normMobile,
        payload.contactNumber,
        payload.email,
        payload.city,
        payload.state,
        payload.pinCode,
        payload.totalExperienceYears,
        payload.totalExperienceMonths,
        payload.currentMonthlySalaryInr,
        payload.expectedMonthlySalaryInr,
        payload.noticePeriod,
        payload.noticePeriod === 'Other' ? payload.customNoticePeriod : null,
        payload.portfolioLink,
        payload.additionalNotes,
        payload.isDraft ? 1 : 0,
        now,
        id
      );

      if (internalHrRemarks !== undefined) {
        db.prepare(
          `UPDATE applications SET position_id = ?, internal_hr_remarks = ?, updated_at = ? WHERE id = ?`
        ).run(payload.positionId, internalHrRemarks, now, existing.application_id);
      } else {
        db.prepare(`UPDATE applications SET position_id = ?, updated_at = ? WHERE id = ?`).run(
          payload.positionId,
          now,
          existing.application_id
        );
      }

      logAudit(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: 'CANDIDATE_UPDATED',
        entityType: 'candidate',
        entityId: id,
        details: { candidateId: id, fullName: payload.fullName },
        ipAddress: getClientIp(req),
      });
    });
    tx();

    res.json({ ok: true });
  });

  app.patch('/api/candidates/:id/remarks', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const remarks = String(req.body?.internalHrRemarks ?? '');
    const appRow = db.prepare('SELECT id FROM applications WHERE candidate_id = ?').get(id) as
      | { id: number }
      | undefined;
    if (!appRow) {
      res.status(404).json({ error: 'Candidate application not found.' });
      return;
    }

    db.prepare('UPDATE applications SET internal_hr_remarks = ?, updated_at = ? WHERE id = ?').run(
      remarks,
      new Date().toISOString(),
      appRow.id
    );

    logAudit(db, {
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: 'HR_REMARKS_UPDATED',
      entityType: 'candidate',
      entityId: id,
      details: { candidateId: id },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  app.patch('/api/candidates/:id/status', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const newStatus = String(req.body?.status || '');
    const remarks = String(req.body?.remarks || '').trim();

    if (!isValidApplicationStatus(newStatus)) {
      res.status(400).json({ error: 'Invalid recruitment status.' });
      return;
    }

    const appRow = db
      .prepare('SELECT id, status FROM applications WHERE candidate_id = ?')
      .get(id) as { id: number; status: ApplicationStatus } | undefined;

    if (!appRow) {
      res.status(404).json({ error: 'Candidate application not found.' });
      return;
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare('UPDATE applications SET status = ?, updated_at = ? WHERE id = ?').run(
        newStatus,
        now,
        appRow.id
      );

      db.prepare(
        `INSERT INTO candidate_status_history (
          candidate_id, application_id, previous_status, new_status,
          changed_by_user_id, changed_by_name, remarks, changed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        appRow.id,
        appRow.status,
        newStatus,
        req.user!.id,
        req.user!.fullName,
        remarks || `Status updated from ${appRow.status} to ${newStatus}`,
        now
      );

      logAudit(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: 'STATUS_CHANGED',
        entityType: 'candidate',
        entityId: id,
        details: {
          candidateId: id,
          previousStatus: appRow.status,
          newStatus,
          remarks,
        },
        ipAddress: getClientIp(req),
      });
    });
    tx();

    res.json({ ok: true, previousStatus: appRow.status, newStatus, changedAt: now });
  });

  app.patch('/api/candidates/:id/archive', requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id, candidate_code FROM candidates WHERE id = ?').get(id) as
      | { id: number; candidate_code: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Candidate not found.' });
      return;
    }
    db.prepare('UPDATE candidates SET is_archived = 1, updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      id
    );
    logAudit(db, {
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: 'CANDIDATE_ARCHIVED',
      entityType: 'candidate',
      entityId: id,
      details: { candidateId: id, candidateCode: existing.candidate_code },
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // ==================== DOCUMENTS (PROTECTED STORAGE) ====================
  app.post('/api/candidates/:id/documents', requireAuth, upload.single('file'), async (req, res, next) => {
    try {
      const candidateId = Number(req.params.id);
      const docType = req.body?.docType === 'portfolio' ? 'portfolio' : 'resume';
      const file = req.file;

      if (!file) {
        res.status(400).json({ error: 'No file uploaded.' });
        return;
      }

      const appRow = db
        .prepare('SELECT id FROM applications WHERE candidate_id = ?')
        .get(candidateId) as { id: number } | undefined;
      if (!appRow) {
        res.status(404).json({ error: 'Candidate not found.' });
        return;
      }

      const saved = await saveUploadedDocument({
        candidateId,
        file,
        docType,
        uploadedByUserId: req.user!.id,
      });

      let analysisId: number | null = null;
      if (
        docType === 'resume' &&
        aiWorker.isOllamaEnabled() &&
        aiWorker.getSetting('AUTO_AI_ON_UPLOAD', 'true') === 'true'
      ) {
        analysisId = aiWorker.enqueueAnalysis({
          candidateId,
          applicationId: appRow.id,
          documentId: saved.documentId,
          extractionStatus: saved.extractionStatus,
          extractionReason: saved.extractionReason,
        });
      }

      logAudit(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: docType === 'resume' ? 'RESUME_UPLOADED' : 'PORTFOLIO_UPLOADED',
        entityType: 'document',
        entityId: saved.documentId,
        details: {
          candidateId,
          filename: file.originalname,
          sizeBytes: file.size,
          extractionStatus: saved.extractionStatus,
        },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        documentId: saved.documentId,
        extractionStatus: saved.extractionStatus,
        analysisId,
      });
    } catch (err) {
      if (err instanceof Error && (err.message.includes('Invalid') || err.message.includes('must be'))) {
        res.status(400).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  app.get('/api/documents/:docId/download', requireAuth, (req, res) => {
    const docId = Number(req.params.docId);
    const doc = db
      .prepare('SELECT * FROM candidate_documents WHERE id = ?')
      .get(docId) as
      | {
          id: number;
          candidate_id: number;
          original_filename: string;
          stored_filename: string;
          mime_type: string;
        }
      | undefined;

    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }

    const fullPath = path.resolve(options.uploadDir, path.basename(doc.stored_filename));
    if (!fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Stored file missing on server disk.' });
      return;
    }

    const inline = req.query.inline === '1' || req.query.inline === 'true';
    const safeName = doc.original_filename.replace(/["\r\n]/g, '_');
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename="${safeName}"`
    );
    fs.createReadStream(fullPath).pipe(res);
  });

  // ==================== LOCAL OLLAMA AI ANALYSIS ====================
  app.post('/api/candidates/:id/ai/analyze', requireAuth, async (req, res) => {
    const candidateId = Number(req.params.id);
    const sync = req.body?.sync === true || req.query.sync === '1';

    const appRow = db
      .prepare('SELECT id FROM applications WHERE candidate_id = ?')
      .get(candidateId) as { id: number } | undefined;
    if (!appRow) {
      res.status(404).json({ error: 'Candidate not found.' });
      return;
    }

    const latestResume = db
      .prepare(
        `SELECT id, extraction_status FROM candidate_documents
         WHERE candidate_id = ? AND doc_type = 'resume'
         ORDER BY uploaded_at DESC, id DESC LIMIT 1`
      )
      .get(candidateId) as { id: number; extraction_status: string } | undefined;

    if (!latestResume) {
      res.status(400).json({ error: 'Upload a PDF or DOCX resume before generating an AI summary.' });
      return;
    }

    if (!aiWorker.isOllamaEnabled()) {
      res.status(400).json({
        error:
          'Local Ollama AI processing is currently disabled in AI Settings. Enable AI in Settings before generating a summary.',
      });
      return;
    }

    const analysisId = aiWorker.enqueueAnalysis({
      candidateId,
      applicationId: appRow.id,
      documentId: latestResume.id,
      extractionStatus: latestResume.extraction_status,
    });

    logAudit(db, {
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: 'AI_ANALYSIS_TRIGGERED',
      entityType: 'ai_analysis',
      entityId: analysisId,
      details: { candidateId, documentId: latestResume.id },
      ipAddress: getClientIp(req),
    });

    if (sync) {
      await aiWorker.processAnalysisById(analysisId);
    }

    const row = db
      .prepare('SELECT * FROM resume_ai_analyses WHERE id = ?')
      .get(analysisId) as Record<string, unknown>;

    res.status(202).json({ analysis: mapAnalysisRow(row) });
  });

  app.get('/api/ai/analyses', requireAuth, (req, res) => {
    const statusFilter = String(req.query.status || 'All');
    const where = ['c.is_archived = 0'];
    const params: unknown[] = [];

    if (statusFilter && statusFilter !== 'All') {
      where.push('a.status = ?');
      params.push(statusFilter);
    }

    const rows = db
      .prepare(
        `SELECT a.*, c.candidate_code, c.full_name, c.city, c.state,
                c.total_experience_years, c.total_experience_months,
                p.title AS position_title, app.status AS recruitment_status
         FROM resume_ai_analyses a
         INNER JOIN (
           SELECT candidate_id, MAX(id) AS max_id FROM resume_ai_analyses GROUP BY candidate_id
         ) latest ON latest.max_id = a.id
         JOIN candidates c ON c.id = a.candidate_id
         JOIN applications app ON app.id = a.application_id
         JOIN job_positions p ON p.id = app.position_id
         WHERE ${where.join(' AND ')}
         ORDER BY a.updated_at DESC`
      )
      .all(...params) as Record<string, unknown>[];

    const summaryCounts = {
      Completed: 0,
      Pending: 0,
      Processing: 0,
      Failed: 0,
      'Manual Review Required': 0,
    };

    const allLatest = db
      .prepare(
        `SELECT a.status FROM resume_ai_analyses a
         INNER JOIN (SELECT candidate_id, MAX(id) AS max_id FROM resume_ai_analyses GROUP BY candidate_id) latest
         ON latest.max_id = a.id
         JOIN candidates c ON c.id = a.candidate_id WHERE c.is_archived = 0`
      )
      .all() as { status: keyof typeof summaryCounts }[];

    allLatest.forEach((r) => {
      if (r.status in summaryCounts) summaryCounts[r.status] += 1;
    });

    res.json({
      counts: summaryCounts,
      items: rows.map((r) => ({
        ...mapAnalysisRow(r),
        candidateCode: String(r.candidate_code),
        candidateName: String(r.full_name),
        positionTitle: String(r.position_title),
        recruitmentStatus: String(r.recruitment_status),
        location: [r.city, r.state].filter(Boolean).join(', '),
      })),
    });
  });

  app.post('/api/ai/retry-failed', requireAuth, (_req, res) => {
    const failedRows = db
      .prepare(
        `SELECT a.id FROM resume_ai_analyses a
         INNER JOIN (SELECT candidate_id, MAX(id) AS max_id FROM resume_ai_analyses GROUP BY candidate_id) latest
         ON latest.max_id = a.id
         WHERE a.status = 'Failed'`
      )
      .all() as { id: number }[];

    const now = new Date().toISOString();
    const stmt = db.prepare(
      `UPDATE resume_ai_analyses SET status = 'Pending', error_message = NULL, updated_at = ? WHERE id = ?`
    );
    for (const row of failedRows) {
      stmt.run(now, row.id);
    }

    if (failedRows.length > 0) {
      setImmediate(() => {
        void aiWorker.drainQueue();
      });
    }

    res.json({ queuedCount: failedRows.length });
  });

  // ==================== INTERVIEWS ====================
  app.get('/api/interviews', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT i.*, c.full_name AS candidate_name, c.candidate_code, p.title AS position_title,
                COALESCE(u.full_name, 'HR') AS created_by_name
         FROM interviews i
         JOIN candidates c ON c.id = i.candidate_id
         JOIN applications app ON app.id = i.application_id
         JOIN job_positions p ON p.id = app.position_id
         LEFT JOIN hr_users u ON u.id = i.created_by_user_id
         WHERE c.is_archived = 0
         ORDER BY i.scheduled_at DESC`
      )
      .all() as Record<string, unknown>[];

    res.json({
      interviews: rows.map((r) => ({
        id: Number(r.id),
        candidateId: Number(r.candidate_id),
        applicationId: Number(r.application_id),
        candidateName: String(r.candidate_name),
        candidateCode: String(r.candidate_code),
        positionTitle: String(r.position_title),
        interviewType: r.interview_type,
        scheduledAt: String(r.scheduled_at),
        interviewerName: String(r.interviewer_name),
        remarks: String(r.remarks || ''),
        feedback: String(r.feedback || ''),
        outcome: r.outcome,
        isFollowup: Boolean(r.is_followup),
        createdByName: String(r.created_by_name),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      })),
    });
  });

  app.post('/api/candidates/:id/interviews', requireAuth, (req, res) => {
    const candidateId = Number(req.params.id);
    const interviewType = String(req.body?.interviewType || '');
    const scheduledAt = String(req.body?.scheduledAt || '').trim();
    const interviewerName = String(req.body?.interviewerName || '').trim();
    const remarks = String(req.body?.remarks || '').trim();
    const isFollowup = Boolean(req.body?.isFollowup);
    const updateStatus = req.body?.updateStatus !== false;

    if (!(INTERVIEW_TYPES as readonly string[]).includes(interviewType)) {
      res.status(400).json({ error: 'Select a valid interview type (Telephonic, Video Call, Physical).' });
      return;
    }
    if (!scheduledAt) {
      res.status(400).json({ error: 'Interview date and time are required.' });
      return;
    }
    if (!interviewerName) {
      res.status(400).json({ error: 'Interviewer name is required.' });
      return;
    }

    const appRow = db
      .prepare('SELECT id, status FROM applications WHERE candidate_id = ?')
      .get(candidateId) as { id: number; status: ApplicationStatus } | undefined;
    if (!appRow) {
      res.status(404).json({ error: 'Candidate not found.' });
      return;
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `INSERT INTO interviews (
            candidate_id, application_id, interview_type, scheduled_at, interviewer_name,
            remarks, feedback, outcome, is_followup, created_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, '', 'Scheduled', ?, ?, ?, ?)`
        )
        .run(
          candidateId,
          appRow.id,
          interviewType,
          scheduledAt,
          interviewerName,
          remarks,
          isFollowup ? 1 : 0,
          req.user!.id,
          now,
          now
        );

      if (updateStatus && appRow.status !== 'Interview Scheduled') {
        db.prepare(`UPDATE applications SET status = 'Interview Scheduled', updated_at = ? WHERE id = ?`).run(
          now,
          appRow.id
        );
        db.prepare(
          `INSERT INTO candidate_status_history (
            candidate_id, application_id, previous_status, new_status,
            changed_by_user_id, changed_by_name, remarks, changed_at
          ) VALUES (?, ?, ?, 'Interview Scheduled', ?, ?, ?, ?)`
        ).run(
          candidateId,
          appRow.id,
          appRow.status,
          req.user!.id,
          req.user!.fullName,
          `${interviewType} interview scheduled with ${interviewerName}`,
          now
        );
      }

      const interviewId = Number(info.lastInsertRowid);
      logAudit(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: isFollowup ? 'FOLLOWUP_INTERVIEW_SCHEDULED' : 'INTERVIEW_SCHEDULED',
        entityType: 'interview',
        entityId: interviewId,
        details: { candidateId, interviewType, scheduledAt, interviewerName },
        ipAddress: getClientIp(req),
      });

      return interviewId;
    });

    const interviewId = tx();
    res.status(201).json({ id: interviewId });
  });

  app.put('/api/interviews/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT id, candidate_id FROM interviews WHERE id = ?').get(id) as
      | { id: number; candidate_id: number }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Interview record not found.' });
      return;
    }

    const outcome = String(req.body?.outcome || 'Scheduled');
    if (!(INTERVIEW_OUTCOMES as readonly string[]).includes(outcome)) {
      res.status(400).json({ error: 'Invalid interview outcome.' });
      return;
    }

    const feedback = String(req.body?.feedback ?? '');
    const remarks = String(req.body?.remarks ?? '');
    const scheduledAt = req.body?.scheduledAt ? String(req.body.scheduledAt) : undefined;
    const now = new Date().toISOString();

    if (scheduledAt) {
      db.prepare(
        `UPDATE interviews SET outcome = ?, feedback = ?, remarks = ?, scheduled_at = ?, updated_at = ? WHERE id = ?`
      ).run(outcome, feedback, remarks, scheduledAt, now, id);
    } else {
      db.prepare(
        `UPDATE interviews SET outcome = ?, feedback = ?, remarks = ?, updated_at = ? WHERE id = ?`
      ).run(outcome, feedback, remarks, now, id);
    }

    logAudit(db, {
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: 'INTERVIEW_UPDATED',
      entityType: 'interview',
      entityId: id,
      details: { candidateId: existing.candidate_id, outcome },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  // ==================== REPORTS & EXPORTS ====================
  app.get('/api/reports/preview', requireAuth, (req, res) => {
    const reportType = (String(req.query.type || 'all_candidates') as ReportType);
    const candidates = queryFilteredCandidates(req.query as Record<string, unknown>) as ExportCandidateRow[];
    const table = buildReportTable(reportType, candidates);
    res.json({ report: table, totalRows: table.rows.length });
  });

  app.get('/api/reports/export', requireAuth, async (req, res, next) => {
    try {
      const reportType = (String(req.query.type || 'all_candidates') as ReportType);
      const format = String(req.query.format || 'xlsx').toLowerCase();
      const candidates = queryFilteredCandidates(req.query as Record<string, unknown>) as ExportCandidateRow[];
      const report = buildReportTable(reportType, candidates);
      const stamp = new Date().toISOString().slice(0, 10);
      const baseFilename = `INGRAIN_${reportType}_${stamp}`;

      logAudit(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: 'REPORT_EXPORTED',
        entityType: 'report',
        details: { reportType, format, rowCount: report.rows.length },
        ipAddress: getClientIp(req),
      });

      if (format === 'csv') {
        const csv = generateCsv(report);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${baseFilename}.csv"`);
        res.send(csv);
        return;
      }

      const xlsx = await generateExcelBuffer(report);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${baseFilename}.xlsx"`);
      res.send(xlsx);
    } catch (err) {
      next(err);
    }
  });

  // ==================== SETTINGS & OLLAMA CONFIG ====================
  app.get('/api/settings', requireAuth, (_req, res) => {
    const lastConnectedRaw = aiWorker.getSetting('OLLAMA_LAST_CONNECTED_AT', '').trim();
    res.json({
      settings: {
        ollamaEnabled: aiWorker.isOllamaEnabled(),
        ollamaBaseUrl: aiWorker.getSetting(
          'OLLAMA_BASE_URL',
          process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434'
        ),
        ollamaModel: aiWorker.getSetting(
          'OLLAMA_MODEL',
          process.env.OLLAMA_MODEL || 'qwen3:4b'
        ),
        ollamaTimeoutMs: Number(
          aiWorker.getSetting('OLLAMA_TIMEOUT_MS', process.env.OLLAMA_TIMEOUT_MS || '180000')
        ),
        ollamaLastConnectedAt: lastConnectedRaw || null,
        autoAiOnUpload: aiWorker.getSetting('AUTO_AI_ON_UPLOAD', 'true') === 'true',
        duplicateWarningEnabled: aiWorker.getSetting('DUPLICATE_WARNING_ENABLED', 'true') === 'true',
        backupRetentionDays: Number(aiWorker.getSetting('BACKUP_RETENTION_DAYS', '30')),
        dataRetentionDays: Number(aiWorker.getSetting('DATA_RETENTION_DAYS', '365')),
      },
    });
  });

  app.put('/api/settings', requireAdmin, (req, res) => {
    const ollamaEnabled = req.body?.ollamaEnabled !== false;
    const baseUrl = String(req.body?.ollamaBaseUrl || '').trim();
    const model = String(req.body?.ollamaModel || '').trim();
    const timeoutMs = Number(req.body?.ollamaTimeoutMs ?? 180000);
    const autoAiOnUpload = req.body?.autoAiOnUpload !== false;
    const duplicateWarningEnabled = req.body?.duplicateWarningEnabled !== false;
    const backupRetentionDays = Math.max(1, Number(req.body?.backupRetentionDays ?? 30));
    const dataRetentionDays = Math.max(30, Number(req.body?.dataRetentionDays ?? 365));

    if (!baseUrl || (!baseUrl.startsWith('http://') && !baseUrl.startsWith('https://'))) {
      res.status(400).json({ error: 'Enter a valid local Ollama HTTP/HTTPS URL.' });
      return;
    }
    if (!model) {
      res.status(400).json({ error: 'Enter an installed Ollama model name.' });
      return;
    }

    const now = new Date().toISOString();
    const upsert = db.prepare(
      `INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );

    const tx = db.transaction(() => {
      upsert.run('OLLAMA_ENABLED', String(ollamaEnabled), now);
      upsert.run('OLLAMA_BASE_URL', baseUrl, now);
      upsert.run('OLLAMA_MODEL', model, now);
      upsert.run('OLLAMA_TIMEOUT_MS', String(Math.max(10000, timeoutMs)), now);
      upsert.run('AUTO_AI_ON_UPLOAD', String(autoAiOnUpload), now);
      upsert.run('DUPLICATE_WARNING_ENABLED', String(duplicateWarningEnabled), now);
      upsert.run('BACKUP_RETENTION_DAYS', String(backupRetentionDays), now);
      upsert.run('DATA_RETENTION_DAYS', String(dataRetentionDays), now);

      logAudit(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: 'SETTINGS_UPDATED',
        entityType: 'system_settings',
        details: {
          ollamaEnabled,
          ollamaBaseUrl: baseUrl,
          ollamaModel: model,
          autoAiOnUpload,
          dataRetentionDays,
        },
        ipAddress: getClientIp(req),
      });
    });
    tx();

    res.json({ ok: true });
  });

  app.post('/api/settings/ollama/test', requireAuth, async (req, res) => {
    const baseUrl =
      String(req.body?.ollamaBaseUrl || '').trim() ||
      aiWorker.getSetting('OLLAMA_BASE_URL', process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434');
    const result = await testOllamaConnection(baseUrl);
    let lastConnectedAt: string | null =
      aiWorker.getSetting('OLLAMA_LAST_CONNECTED_AT', '').trim() || null;
    if (result.reachable) {
      lastConnectedAt = new Date().toISOString();
      aiWorker.setSetting('OLLAMA_LAST_CONNECTED_AT', lastConnectedAt);
    }
    res.json({ ...result, lastConnectedAt });
  });

  app.post('/api/settings/ollama/test-analysis', requireAdmin, async (req, res) => {
    if (!aiWorker.isOllamaEnabled()) {
      res.status(400).json({
        success: false,
        error: 'Local Ollama AI is currently disabled. Enable AI before running a test analysis.',
      });
      return;
    }

    const baseUrl =
      String(req.body?.ollamaBaseUrl || '').trim() ||
      aiWorker.getSetting('OLLAMA_BASE_URL', process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434');
    const model =
      String(req.body?.ollamaModel || '').trim() ||
      aiWorker.getSetting('OLLAMA_MODEL', process.env.OLLAMA_MODEL || 'qwen3:4b');
    const timeoutMs = Number(
      aiWorker.getSetting('OLLAMA_TIMEOUT_MS', process.env.OLLAMA_TIMEOUT_MS || '180000')
    );

    const result = await runSampleResumeAnalysisTest({
      baseUrl,
      model,
      timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 180000,
    });

    let lastConnectedAt: string | null =
      aiWorker.getSetting('OLLAMA_LAST_CONNECTED_AT', '').trim() || null;
    if (result.success) {
      lastConnectedAt = new Date().toISOString();
      aiWorker.setSetting('OLLAMA_LAST_CONNECTED_AT', lastConnectedAt);
    }

    logAudit(db, {
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: 'OLLAMA_TEST_ANALYSIS',
      entityType: 'ollama_ai',
      details: {
        success: result.success,
        model: result.model,
        durationMs: result.durationMs,
        error: result.error || null,
      },
      ipAddress: getClientIp(req),
    });

    res.json({ ...result, lastConnectedAt });
  });

  // ==================== HR USER MANAGEMENT (ADMIN ONLY) ====================
  app.get('/api/users', requireAdmin, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT id, full_name, email, role, is_active, created_at, updated_at
         FROM hr_users ORDER BY role ASC, full_name ASC`
      )
      .all() as Record<string, unknown>[];

    res.json({
      users: rows.map((r) => ({
        id: Number(r.id),
        fullName: String(r.full_name),
        email: String(r.email),
        role: r.role,
        isActive: Boolean(r.is_active),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      })),
    });
  });

  app.post('/api/users', requireAdmin, (req, res) => {
    const fullName = String(req.body?.fullName || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const role = req.body?.role === 'admin' ? 'admin' : 'hr_user';

    if (!fullName || !email || password.length < 8) {
      res
        .status(400)
        .json({ error: 'Full name, valid email, and a password of at least 8 characters are required.' });
      return;
    }

    const now = new Date().toISOString();
    try {
      const info = db
        .prepare(
          `INSERT INTO hr_users (full_name, email, password_hash, role, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, ?, ?)`
        )
        .run(fullName, email, hashPassword(password), role, now, now);

      const userId = Number(info.lastInsertRowid);
      logAudit(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: 'HR_USER_CREATED',
        entityType: 'hr_user',
        entityId: userId,
        details: { email, role },
        ipAddress: getClientIp(req),
      });

      res.status(201).json({
        user: { id: userId, fullName, email, role, isActive: true, createdAt: now, updatedAt: now },
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes('UNIQUE')) {
        res.status(409).json({ error: 'An HR user with this email already exists.' });
        return;
      }
      throw err;
    }
  });

  app.patch('/api/users/:id/toggle', requireAdmin, (req, res) => {
    const targetId = Number(req.params.id);
    if (targetId === req.user!.id) {
      res.status(400).json({ error: 'You cannot deactivate your own Administrator account.' });
      return;
    }
    const row = db
      .prepare('SELECT id, email, is_active FROM hr_users WHERE id = ?')
      .get(targetId) as { id: number; email: string; is_active: number } | undefined;
    if (!row) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const nextState = row.is_active ? 0 : 1;
    db.prepare('UPDATE hr_users SET is_active = ?, updated_at = ? WHERE id = ?').run(
      nextState,
      new Date().toISOString(),
      targetId
    );
    logAudit(db, {
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.role,
      action: nextState ? 'HR_USER_ACTIVATED' : 'HR_USER_DEACTIVATED',
      entityType: 'hr_user',
      entityId: targetId,
      details: { email: row.email },
      ipAddress: getClientIp(req),
    });
    res.json({ isActive: Boolean(nextState) });
  });

  // ==================== BACKUPS & AUDIT LOGS (ADMIN ONLY) ====================
  app.get('/api/backups', requireAdmin, (_req, res) => {
    res.json({ backups: listSystemBackups(options.backupDir) });
  });

  app.post('/api/backups', requireAdmin, async (req, res, next) => {
    try {
      const backup = await createSystemBackup({
        db,
        uploadDir: options.uploadDir,
        backupDir: options.backupDir,
      });
      logAudit(db, {
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.role,
        action: 'BACKUP_CREATED',
        entityType: 'backup',
        entityId: backup.id,
        details: { dbSizeBytes: backup.dbSizeBytes, uploadsCount: backup.uploadsCount },
        ipAddress: getClientIp(req),
      });
      res.status(201).json({ backup });
    } catch (err) {
      next(err);
    }
  });

  // ==================== ADMIN DEMO CLEANUP MIGRATION & RETENTION ====================
  app.get('/api/admin/demo-cleanup/preview', requireAdmin, (_req, res) => {
    res.json({ preview: previewLegacyDemoData(db) });
  });

  app.post('/api/admin/demo-cleanup/execute', requireAdmin, async (req, res, next) => {
    try {
      const confirmation = String(req.body?.confirmation || '').trim();
      if (confirmation !== 'CONFIRM DEMO CLEANUP') {
        res.status(400).json({
          error:
            'Explicit confirmation required. Type "CONFIRM DEMO CLEANUP" to back up the database and remove legacy demo records.',
        });
        return;
      }

      const backup = await createSystemBackup({
        db,
        uploadDir: options.uploadDir,
        backupDir: options.backupDir,
      });

      const result = executeLegacyDemoCleanup({
        db,
        uploadDir: options.uploadDir,
        actor: {
          id: req.user!.id,
          fullName: req.user!.fullName,
          role: req.user!.role,
        },
        ipAddress: getClientIp(req),
      });

      res.json({ backup, result });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/admin/retention/purge', requireAdmin, async (req, res, next) => {
    try {
      const confirmation = String(req.body?.confirmation || '').trim();
      if (confirmation !== 'CONFIRM RETENTION PURGE') {
        res.status(400).json({
          error:
            'Explicit confirmation required. Type "CONFIRM RETENTION PURGE" to purge expired archived records.',
        });
        return;
      }

      const retentionDays = Math.max(
        30,
        Number(aiWorker.getSetting('DATA_RETENTION_DAYS', '365'))
      );
      const cutoffIso = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();

      const expired = db
        .prepare(
          `SELECT id, candidate_code FROM candidates WHERE is_archived = 1 AND updated_at < ?`
        )
        .all(cutoffIso) as { id: number; candidate_code: string }[];

      const backup = await createSystemBackup({
        db,
        uploadDir: options.uploadDir,
        backupDir: options.backupDir,
      });

      if (expired.length === 0) {
        res.json({
          backup,
          purgedCandidates: 0,
          purgedFiles: 0,
          retentionDays,
        });
        return;
      }

      const ids = expired.map((e) => e.id);
      const placeholders = ids.map(() => '?').join(',');
      const docs = db
        .prepare(
          `SELECT stored_filename FROM candidate_documents WHERE candidate_id IN (${placeholders})`
        )
        .all(...ids) as { stored_filename: string }[];

      const tx = db.transaction(() => {
        db.prepare(`DELETE FROM candidates WHERE id IN (${placeholders})`).run(...ids);
        logAudit(db, {
          userId: req.user!.id,
          userName: req.user!.fullName,
          userRole: req.user!.role,
          action: 'DATA_RETENTION_PURGE',
          entityType: 'candidate',
          details: {
            retentionDays,
            cutoffIso,
            purgedCandidateCodes: expired.map((e) => e.candidate_code),
            backupId: backup.id,
          },
          ipAddress: getClientIp(req),
        });
      });
      tx();

      let purgedFiles = 0;
      for (const d of docs) {
        const filePath = path.join(options.uploadDir, path.basename(d.stored_filename));
        if (fs.existsSync(filePath)) {
          try {
            fs.unlinkSync(filePath);
            purgedFiles += 1;
          } catch {
            // ignore
          }
        }
      }

      res.json({
        backup,
        purgedCandidates: ids.length,
        purgedFiles,
        retentionDays,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/audit-logs', requireAdmin, (req, res) => {
    const search = String(req.query.search || '').trim();
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 80)));

    const rows = search
      ? (db
          .prepare(
            `SELECT * FROM audit_logs
             WHERE user_name LIKE ? OR action LIKE ? OR entity_type LIKE ? OR details_json LIKE ?
             ORDER BY created_at DESC LIMIT ?`
          )
          .all(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`, limit) as Record<
          string,
          unknown
        >[])
      : (db
          .prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?`)
          .all(limit) as Record<string, unknown>[]);

    res.json({
      logs: rows.map((r) => ({
        id: Number(r.id),
        userId: r.user_id ? Number(r.user_id) : null,
        userName: String(r.user_name),
        userRole: String(r.user_role),
        action: String(r.action),
        entityType: String(r.entity_type),
        entityId: (r.entity_id as string) || null,
        details: parseJsonSafe<Record<string, unknown>>(r.details_json as string, {}),
        ipAddress: (r.ip_address as string) || null,
        createdAt: String(r.created_at),
      })),
    });
  });

  // Global API error handler
  app.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(400).json({ error: 'Uploaded file exceeds the maximum allowed size (15 MB).' });
        return;
      }
      res.status(400).json({ error: `File upload error: ${err.message}` });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    logger.error('unhandled_api_error', { message });
    res.status(500).json({ error: message });
  });

  return { app, db, aiWorker };
}
