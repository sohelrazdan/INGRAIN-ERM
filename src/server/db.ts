import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { formatCandidateCode } from '../shared/validation';

export interface DbOptions {
  dbPath: string;
  uploadDir: string;
  seedSampleCandidates?: boolean;
}

export const DEFAULT_POSITIONS = [
  {
    displayOrder: 1,
    title: 'Junior Architect',
    department: 'Architecture',
    minExp: 1,
    maxExp: 3,
    description:
      'Assist senior architects in concept development, GFC working drawings, municipal approval sets, 3D visualization, and site coordination across residential and institutional projects.',
    mandatorySkills: ['AutoCAD', 'Revit', 'SketchUp', 'Working Drawings', 'B.Arch'],
    preferredSkills: ['Lumion', 'V-Ray', 'Adobe Photoshop', 'Enscape'],
  },
  {
    displayOrder: 2,
    title: 'Interior Designer',
    department: 'Interiors',
    minExp: 1,
    maxExp: 5,
    description:
      'Develop spatial layouts, material boards, bespoke joinery details, lighting plans, and site execution coordination for commercial, hospitality, and residential interiors.',
    mandatorySkills: ['AutoCAD', 'SketchUp', 'Material Finishes', 'Joinery Detailing', 'Space Planning'],
    preferredSkills: ['3ds Max', 'V-Ray', 'BOQ Preparation', 'Lighting Design'],
  },
  {
    displayOrder: 3,
    title: 'Purchase Manager',
    department: 'Procurement',
    minExp: 4,
    maxExp: 10,
    description:
      'Manage vendor empanelment, material procurement, rate negotiations, purchase orders, delivery schedules, and cost optimization across construction and interior projects.',
    mandatorySkills: ['Vendor Management', 'Rate Negotiation', 'Procurement Planning', 'PO & Billing', 'MS Excel'],
    preferredSkills: ['Building Materials Knowledge', 'ERP / Tally', 'BOQ Comparison', 'Inventory Control'],
  },
  {
    displayOrder: 4,
    title: '3D Visualiser',
    department: 'Visualization',
    minExp: 1,
    maxExp: 6,
    description:
      'Create photorealistic architectural and interior 3D renders, walkthroughs, lighting studies, and presentation visuals aligned with INGRAIN design intent.',
    mandatorySkills: ['3ds Max', 'V-Ray / Corona', 'SketchUp', 'Adobe Photoshop', 'Lighting & Texturing'],
    preferredSkills: ['Lumion', 'Enscape', 'Blender', 'Unreal Engine', 'Post-Production'],
  },
  {
    displayOrder: 5,
    title: 'Draftsman',
    department: 'CAD & Documentation',
    minExp: 1,
    maxExp: 7,
    description:
      'Prepare accurate architectural and interior working drawings, municipal submission sets, detailing sheets, and as-built documentation under studio CAD standards.',
    mandatorySkills: ['AutoCAD 2D', 'Architectural Drafting', 'GFC Drawings', 'Layer Standards'],
    preferredSkills: ['Revit', 'SketchUp', 'PDF Plotting & Markup'],
  },
  {
    displayOrder: 6,
    title: 'Business Development Associate (Real Estate)',
    department: 'Business Development',
    minExp: 1,
    maxExp: 5,
    description:
      'Build real estate developer and institutional relationships, qualify incoming project leads, coordinate studio presentations, and support proposal follow-ups.',
    mandatorySkills: ['Real Estate Networking', 'Client Acquisition', 'Lead Follow-up', 'Communication', 'Proposals'],
    preferredSkills: ['CRM Management', 'Architecture / Construction Industry Exposure', 'Negotiation'],
  },
  {
    displayOrder: 7,
    title: 'Senior Interior Designer',
    department: 'Interiors',
    minExp: 5,
    maxExp: 10,
    description:
      'Lead luxury residential, hospitality, and commercial interior studios from concept to handover, overseeing design detailing, client sign-offs, BOQs, and site execution teams.',
    mandatorySkills: ['Interior Design Leadership', 'AutoCAD', 'Detailed Joinery & MEP Coordination', 'Client Management', 'BOQ & Budgeting'],
    preferredSkills: ['3ds Max', 'SketchUp', 'Vendor Curation', 'Site Quality Audits'],
  },
  {
    displayOrder: 8,
    title: 'Associate Architect',
    department: 'Architecture',
    minExp: 7,
    maxExp: 15,
    description:
      'Direct studio verticals, manage key client relationships, oversee project delivery quality, QA/QC design reviews, statutory approvals, and executive design presentations.',
    mandatorySkills: ['Studio Leadership', 'Architectural Detailing', 'Statutory Approvals', 'Project Delivery'],
    preferredSkills: ['BIM Management', 'Urban Design', 'Green Building Certification'],
  },
  {
    displayOrder: 9,
    title: 'Architect (Freshers)',
    department: 'Architecture',
    minExp: 0,
    maxExp: 1,
    description:
      'Entry-level architectural role supporting concept sketches, 3D massing models, presentation boards, drafting revisions, and studio documentation under senior mentorship.',
    mandatorySkills: ['B.Arch', 'AutoCAD', 'SketchUp', 'Design Presentation'],
    preferredSkills: ['Revit', 'Adobe Photoshop', 'InDesign', 'Lumion'],
  },
  {
    displayOrder: 10,
    title: 'Internship',
    department: 'Architecture & Interiors',
    minExp: 0,
    maxExp: 1,
    description:
      'Architectural and interior design studio internship providing hands-on exposure to design development, physical/3D modeling, working drawings, and site visits.',
    mandatorySkills: ['AutoCAD', 'SketchUp', 'Design Portfolio', 'Pursuing B.Arch / Interior Design'],
    preferredSkills: ['Photoshop', 'Revit', 'Rhino / Lumion', 'Model Making'],
  },
  {
    displayOrder: 11,
    title: 'Project Manager (Construction)',
    department: 'Project Management',
    minExp: 5,
    maxExp: 12,
    description:
      'Own end-to-end construction schedules, contractor billing, QA/QC site inspections, safety compliance, cost tracking, and client progress reporting across active project sites.',
    mandatorySkills: ['Construction Site Execution', 'Project Scheduling', 'Contractor Billing & Reconciliation', 'QA/QC Supervision'],
    preferredSkills: ['MS Project / Primavera', 'AutoCAD', 'RERA Compliance', 'Safety Management'],
  },
  {
    displayOrder: 12,
    title: 'Civil Draughtsman',
    department: 'CAD & Civil Engineering',
    minExp: 1,
    maxExp: 7,
    description:
      'Prepare civil, structural coordination, RCC detailing, site grading, drainage, and infrastructure working drawings aligned with engineering and municipal standards.',
    mandatorySkills: ['AutoCAD Civil / 2D', 'RCC & Structural Drafting', 'Site Layout Drawings', 'Quantity Measurement'],
    preferredSkills: ['Civil 3D', 'Revit Structure', 'Bar Bending Schedules', 'IS Code Conventions'],
  },
  {
    displayOrder: 13,
    title: 'Driver',
    department: 'Operations & Logistics',
    minExp: 2,
    maxExp: 15,
    description:
      'Provide safe, punctual transport for studio leadership, site visits, material sample deliveries, and official errands with proper vehicle upkeep and route knowledge.',
    mandatorySkills: ['Valid Driving License', 'Safe Driving Record', 'Local Route Knowledge', 'Punctuality'],
    preferredSkills: ['Vehicle Maintenance Basics', 'GPS Navigation', 'Multi-City Site Travel'],
  },
  {
    displayOrder: 14,
    title: 'Office Assistant',
    department: 'Administration',
    minExp: 1,
    maxExp: 5,
    description:
      'Support studio administration, document filing, courier and vendor coordination, reception support, stationery inventory, and day-to-day operational logistics.',
    mandatorySkills: ['MS Office', 'Documentation & Filing', 'Office Coordination', 'Communication'],
    preferredSkills: ['Tally Basics', 'Inventory Tracking', 'Travel Scheduling'],
  },
  {
    displayOrder: 15,
    title: 'Telecaller',
    department: 'Business Development',
    minExp: 0,
    maxExp: 4,
    description:
      'Conduct structured outbound and inbound calling to clients and developers, qualify project inquiries, schedule studio consultations, and maintain accurate call and lead logs.',
    mandatorySkills: ['Outbound Calling', 'Lead Qualification', 'English & Hindi Fluency', 'MS Excel'],
    preferredSkills: ['Marathi Fluency', 'CRM Tracking', 'Real Estate Outreach'],
  },
  {
    displayOrder: 16,
    title: 'Architect - Mid Level',
    department: 'Architecture',
    minExp: 3,
    maxExp: 7,
    description:
      'Independently handle architectural design development, working drawing packages, consultant coordination, statutory submissions, and site execution follow-ups across studio projects.',
    mandatorySkills: ['B.Arch', 'AutoCAD', 'Revit / BIM', 'GFC Working Drawings', 'Consultant & Site Coordination'],
    preferredSkills: ['NBC / DCR Compliance', 'SketchUp', 'Lumion / Enscape', 'Client Presentations'],
  },
];

const LEGACY_SUPERSEDED_POSITION_TITLES = [
  'Senior Architect',
  'Project Manager',
  'Business Development Manager',
  'Telecaller / Business Promoter',
  'Tender Executive',
];

export function initializeDatabase(options: DbOptions): Database.Database {
  fs.mkdirSync(path.dirname(options.dbPath), { recursive: true });
  fs.mkdirSync(options.uploadDir, { recursive: true });

  const db = new Database(options.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  runMigrations(db);
  seedInitialData(db);

  return db;
}

function runMigrations(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = new Set(
    (
      db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]
    ).map((r) => r.version)
  );

  if (!applied.has(1)) {
    const tx = db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS hr_users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          full_name TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('admin', 'hr_user')),
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS job_positions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL UNIQUE COLLATE NOCASE,
          department TEXT NOT NULL DEFAULT 'Architecture',
          min_experience_years REAL NOT NULL DEFAULT 0,
          max_experience_years REAL,
          description TEXT NOT NULL DEFAULT '',
          mandatory_skills TEXT NOT NULL DEFAULT '[]',
          preferred_skills TEXT NOT NULL DEFAULT '[]',
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS candidates (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          candidate_code TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          normalized_mobile TEXT,
          contact_number TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
          city TEXT NOT NULL DEFAULT '',
          state TEXT NOT NULL DEFAULT '',
          pin_code TEXT NOT NULL DEFAULT '',
          total_experience_years INTEGER NOT NULL DEFAULT 0,
          total_experience_months INTEGER NOT NULL DEFAULT 0,
          current_monthly_salary_inr INTEGER,
          expected_monthly_salary_inr INTEGER,
          notice_period TEXT NOT NULL DEFAULT '30 Days',
          custom_notice_period TEXT,
          portfolio_link TEXT NOT NULL DEFAULT '',
          additional_notes TEXT NOT NULL DEFAULT '',
          consent_given INTEGER NOT NULL DEFAULT 0,
          consent_timestamp TEXT,
          source TEXT NOT NULL DEFAULT 'hr_entry' CHECK (source IN ('hr_entry', 'self_submission')),
          is_draft INTEGER NOT NULL DEFAULT 0,
          is_archived INTEGER NOT NULL DEFAULT 0,
          created_by_user_id INTEGER REFERENCES hr_users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS applications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
          position_id INTEGER NOT NULL REFERENCES job_positions(id) ON DELETE RESTRICT,
          status TEXT NOT NULL DEFAULT 'New' CHECK (status IN (
            'New', 'HR Screening', 'Shortlisted', 'Interview Scheduled',
            'Selected', 'Hired', 'On Hold', 'Rejected', 'Withdrawn'
          )),
          internal_hr_remarks TEXT NOT NULL DEFAULT '',
          submitted_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS candidate_documents (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
          doc_type TEXT NOT NULL CHECK (doc_type IN ('resume', 'portfolio')),
          original_filename TEXT NOT NULL,
          stored_filename TEXT NOT NULL UNIQUE,
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          sha256_hash TEXT NOT NULL,
          extracted_text TEXT NOT NULL DEFAULT '',
          extraction_status TEXT NOT NULL DEFAULT 'pending' CHECK (extraction_status IN (
            'pending', 'completed', 'manual_review_required', 'failed'
          )),
          uploaded_by_user_id INTEGER REFERENCES hr_users(id) ON DELETE SET NULL,
          uploaded_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS resume_ai_analyses (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
          application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
          document_id INTEGER REFERENCES candidate_documents(id) ON DELETE SET NULL,
          status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN (
            'Pending', 'Processing', 'Completed', 'Failed', 'Manual Review Required'
          )),
          model_name TEXT,
          ollama_base_url TEXT,
          professional_summary TEXT,
          extracted_info_json TEXT,
          job_relevant_experience TEXT,
          key_strengths_json TEXT,
          verification_items_json TEXT,
          interview_questions_json TEXT,
          discrepancies_json TEXT,
          ai_limitations_note TEXT,
          error_message TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          completed_at TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS interviews (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
          application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
          interview_type TEXT NOT NULL CHECK (interview_type IN ('Telephonic', 'Video Call', 'Physical')),
          scheduled_at TEXT NOT NULL,
          interviewer_name TEXT NOT NULL,
          remarks TEXT NOT NULL DEFAULT '',
          feedback TEXT NOT NULL DEFAULT '',
          outcome TEXT NOT NULL DEFAULT 'Scheduled' CHECK (outcome IN (
            'Scheduled', 'Completed', 'Rescheduled', 'No Show', 'Cancelled'
          )),
          is_followup INTEGER NOT NULL DEFAULT 0,
          created_by_user_id INTEGER REFERENCES hr_users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS candidate_status_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          candidate_id INTEGER NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
          application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
          previous_status TEXT,
          new_status TEXT NOT NULL,
          changed_by_user_id INTEGER REFERENCES hr_users(id) ON DELETE SET NULL,
          changed_by_name TEXT NOT NULL,
          remarks TEXT NOT NULL DEFAULT '',
          changed_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER REFERENCES hr_users(id) ON DELETE SET NULL,
          user_name TEXT NOT NULL,
          user_role TEXT NOT NULL,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT,
          details_json TEXT NOT NULL DEFAULT '{}',
          ip_address TEXT,
          created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS system_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_candidates_mobile ON candidates(normalized_mobile);
        CREATE INDEX IF NOT EXISTS idx_candidates_email ON candidates(email);
        CREATE INDEX IF NOT EXISTS idx_candidates_created_at ON candidates(created_at);
        CREATE INDEX IF NOT EXISTS idx_applications_candidate ON applications(candidate_id);
        CREATE INDEX IF NOT EXISTS idx_applications_position ON applications(position_id);
        CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);
        CREATE INDEX IF NOT EXISTS idx_applications_submitted ON applications(submitted_at);
        CREATE INDEX IF NOT EXISTS idx_documents_candidate ON candidate_documents(candidate_id);
        CREATE INDEX IF NOT EXISTS idx_ai_candidate ON resume_ai_analyses(candidate_id);
        CREATE INDEX IF NOT EXISTS idx_ai_status ON resume_ai_analyses(status);
        CREATE INDEX IF NOT EXISTS idx_interviews_scheduled ON interviews(scheduled_at);
        CREATE INDEX IF NOT EXISTS idx_interviews_candidate ON interviews(candidate_id);
        CREATE INDEX IF NOT EXISTS idx_status_history_candidate ON candidate_status_history(candidate_id);
        CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
      `);

      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)').run(
        new Date().toISOString()
      );
    });
    tx();
  }

  if (!applied.has(2)) {
    const tx = db.transaction(() => {
      const cols = db.prepare('PRAGMA table_info(job_positions)').all() as { name: string }[];
      if (!cols.some((c) => c.name === 'display_order')) {
        db.exec('ALTER TABLE job_positions ADD COLUMN display_order INTEGER NOT NULL DEFAULT 1000');
      }

      const now = new Date().toISOString();

      // Synchronize the 16 canonical INGRAIN job positions in exact required order (1..16).
      // Existing positions matching by title keep their IDs so candidate applications stay linked.
      const findByTitle = db.prepare(
        'SELECT id FROM job_positions WHERE LOWER(TRIM(title)) = LOWER(?)'
      );
      const updateCanonical = db.prepare(
        `UPDATE job_positions
         SET title = ?, display_order = ?, is_active = 1, updated_at = ?
         WHERE id = ?`
      );
      const insertCanonical = db.prepare(
        `INSERT INTO job_positions (
          title, department, min_experience_years, max_experience_years,
          description, mandatory_skills, preferred_skills, is_active, display_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      );

      for (const pos of DEFAULT_POSITIONS) {
        const existing = findByTitle.get(pos.title) as { id: number } | undefined;
        if (existing) {
          updateCanonical.run(pos.title, pos.displayOrder, now, existing.id);
        } else {
          insertCanonical.run(
            pos.title,
            pos.department,
            pos.minExp,
            pos.maxExp,
            pos.description,
            JSON.stringify(pos.mandatorySkills),
            JSON.stringify(pos.preferredSkills),
            pos.displayOrder,
            now,
            now
          );
        }
      }

      // Preserve superseded legacy default positions in the DB for historical candidate records,
      // deactivating them so the candidate form shows the exact 16 required active roles by default.
      const deactivateLegacy = db.prepare(
        `UPDATE job_positions
         SET is_active = 0, display_order = 1000 + id, updated_at = ?
         WHERE LOWER(TRIM(title)) = LOWER(?)`
      );
      for (const legacyTitle of LEGACY_SUPERSEDED_POSITION_TITLES) {
        deactivateLegacy.run(now, legacyTitle);
      }

      // Keep any custom HR-added positions active right after the 16 core positions
      db.prepare(
        `UPDATE job_positions
         SET display_order = 100 + id
         WHERE display_order = 1000 AND is_active = 1`
      ).run();

      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)').run(now);
    });
    tx();
  }
}

export function generateNextCandidateCode(db: Database.Database, date = new Date()): string {
  const year = date.getFullYear();
  const prefix = `ING-HR-${year}-`;
  const row = db
    .prepare(
      `SELECT candidate_code FROM candidates WHERE candidate_code LIKE ? ORDER BY id DESC LIMIT 1`
    )
    .get(`${prefix}%`) as { candidate_code: string } | undefined;

  let nextSeq = 1;
  if (row?.candidate_code) {
    const suffix = row.candidate_code.slice(prefix.length);
    const parsed = Number.parseInt(suffix, 10);
    if (!Number.isNaN(parsed)) {
      nextSeq = parsed + 1;
    }
  }
  return formatCandidateCode(year, nextSeq);
}

export function logAudit(
  db: Database.Database,
  params: {
    userId: number | null;
    userName: string;
    userRole: string;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    details?: Record<string, unknown>;
    ipAddress?: string | null;
  }
) {
  db.prepare(
    `INSERT INTO audit_logs (user_id, user_name, user_role, action, entity_type, entity_id, details_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.userId,
    params.userName,
    params.userRole,
    params.action,
    params.entityType,
    params.entityId !== undefined && params.entityId !== null ? String(params.entityId) : null,
    JSON.stringify(params.details || {}),
    params.ipAddress || null,
    new Date().toISOString()
  );
}

function seedInitialData(db: Database.Database) {
  const now = new Date().toISOString();

  // Default system settings (inserted only if not already configured)
  const defaultSettings: [string, string][] = [
    ['OLLAMA_ENABLED', process.env.OLLAMA_ENABLED ?? 'true'],
    ['OLLAMA_BASE_URL', process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434'],
    ['OLLAMA_MODEL', process.env.OLLAMA_MODEL || 'qwen3:4b'],
    ['OLLAMA_TIMEOUT_MS', process.env.OLLAMA_TIMEOUT_MS || '180000'],
    ['OLLAMA_LAST_CONNECTED_AT', ''],
    ['AUTO_AI_ON_UPLOAD', 'true'],
    ['DUPLICATE_WARNING_ENABLED', 'true'],
    ['BACKUP_RETENTION_DAYS', '30'],
    ['DATA_RETENTION_DAYS', '365'],
  ];

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)'
  );
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v, now);
  }

  // Seed standard INGRAIN Architects job positions catalog if none exist.
  // Fresh installations start with 0 candidates, 0 interviews, 0 AI analyses, and 0 hardcoded HR accounts.
  const posCount = (
    db.prepare('SELECT COUNT(*) as c FROM job_positions').get() as { c: number }
  ).c;

  if (posCount === 0) {
    const insertPos = db.prepare(
      `INSERT INTO job_positions (
        title, department, min_experience_years, max_experience_years,
        description, mandatory_skills, preferred_skills, is_active, display_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    );
    for (const pos of DEFAULT_POSITIONS) {
      insertPos.run(
        pos.title,
        pos.department,
        pos.minExp,
        pos.maxExp,
        pos.description,
        JSON.stringify(pos.mandatorySkills),
        JSON.stringify(pos.preferredSkills),
        pos.displayOrder,
        now,
        now
      );
    }
  }
}

/**
 * Signatures of legacy pilot demo records created by pre-production builds.
 * Used strictly by the administrator-confirmed demo cleanup migration so
 * genuine production candidate records are never affected.
 */
const LEGACY_DEMO_CANDIDATE_EMAILS = new Set([
  'ananya.deshpande@archmail.in',
  'siddhesh.patil.pm@gmail.com',
  'riya.chatterjee.id@gmail.com',
  'karan.malhotra.arch@outlook.com',
  'prashant.jadhav.cad@gmail.com',
  'sneha.iyer.qs@gmail.com',
  'vikram.joshi.arch@gmail.com',
  'neha.sawant.bd@gmail.com',
]);

const LEGACY_DEMO_CANDIDATE_NAMES = new Set([
  'ananya deshpande',
  'siddheshwar patil',
  'riya chatterjee',
  'karan malhotra',
  'prashant jadhav',
  'sneha iyer',
  'vikramaditya joshi',
  'neha sawant',
]);

export function previewLegacyDemoData(db: Database.Database) {
  const allCandidates = db
    .prepare(
      `SELECT id, candidate_code, full_name, email, created_at
       FROM candidates ORDER BY id ASC`
    )
    .all() as {
    id: number;
    candidate_code: string;
    full_name: string;
    email: string;
    created_at: string;
  }[];

  const demoCandidates = allCandidates.filter((c) => {
    const email = (c.email || '').trim().toLowerCase();
    const name = (c.full_name || '').trim().toLowerCase();
    return LEGACY_DEMO_CANDIDATE_EMAILS.has(email) && LEGACY_DEMO_CANDIDATE_NAMES.has(name);
  });

  const allUsers = db
    .prepare(`SELECT id, full_name, email, role FROM hr_users ORDER BY id ASC`)
    .all() as { id: number; full_name: string; email: string; role: 'admin' | 'hr_user' }[];

  const demoUsers = allUsers.filter(
    (u) =>
      (u.email === 'admin@ingrainarchitects.com' && u.full_name === 'Rohan Kulkarni') ||
      (u.email === 'hr@ingrainarchitects.com' && u.full_name === 'Meera Deshmukh')
  );

  return {
    candidateCount: demoCandidates.length,
    candidates: demoCandidates.map((c) => ({
      id: c.id,
      candidateCode: c.candidate_code,
      fullName: c.full_name,
      email: c.email,
      submittedAt: c.created_at,
    })),
    demoUserCount: demoUsers.length,
    demoUsers: demoUsers.map((u) => ({
      id: u.id,
      fullName: u.full_name,
      email: u.email,
      role: u.role,
    })),
    genuineCandidatesPreserved: allCandidates.length - demoCandidates.length,
  };
}

/**
 * Deletes ONLY confirmed legacy pilot demo candidate records and their
 * demo document files. Preserves all genuine candidate records, production
 * uploads, interviews, and full audit history.
 */
export function executeLegacyDemoCleanup(params: {
  db: Database.Database;
  uploadDir: string;
  actor: { id: number | null; fullName: string; role: string };
  ipAddress?: string;
}): { deletedCandidates: number; deletedFiles: number; preservedCandidates: number } {
  const preview = previewLegacyDemoData(params.db);
  const demoIds = preview.candidates.map((c) => c.id);

  if (demoIds.length === 0) {
    return {
      deletedCandidates: 0,
      deletedFiles: 0,
      preservedCandidates: preview.genuineCandidatesPreserved,
    };
  }

  const placeholders = demoIds.map(() => '?').join(',');
  const docRows = params.db
    .prepare(
      `SELECT stored_filename FROM candidate_documents WHERE candidate_id IN (${placeholders})`
    )
    .all(...demoIds) as { stored_filename: string }[];

  const tx = params.db.transaction(() => {
    params.db
      .prepare(`DELETE FROM candidates WHERE id IN (${placeholders})`)
      .run(...demoIds);

    logAudit(params.db, {
      userId: params.actor.id,
      userName: params.actor.fullName,
      userRole: params.actor.role,
      action: 'DEMO_DATA_CLEANUP',
      entityType: 'database_migration',
      details: {
        deletedCandidateIds: demoIds,
        deletedCandidateCodes: preview.candidates.map((c) => c.candidateCode),
        preservedCandidates: preview.genuineCandidatesPreserved,
      },
      ipAddress: params.ipAddress,
    });
  });
  tx();

  let deletedFiles = 0;
  for (const row of docRows) {
    const filePath = path.join(params.uploadDir, path.basename(row.stored_filename));
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
        deletedFiles += 1;
      } catch {
        // Non-fatal file cleanup failure
      }
    }
  }

  return {
    deletedCandidates: demoIds.length,
    deletedFiles,
    preservedCandidates: preview.genuineCandidatesPreserved,
  };
}
