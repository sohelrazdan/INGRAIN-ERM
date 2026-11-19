import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { hashPassword, verifyPassword } from './auth';
import { buildSimplePdfBuffer } from './extractor';
import { formatCandidateCode, normalizeIndianMobile } from '../shared/validation';

export interface DbOptions {
  dbPath: string;
  uploadDir: string;
  seedSampleCandidates?: boolean;
}

const DEFAULT_POSITIONS = [
  {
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
    title: 'Senior Architect',
    department: 'Architecture',
    minExp: 5,
    maxExp: 10,
    description:
      'Lead architectural design studios from concept to construction documentation, coordinate MEP/structural consultants, review statutory compliance (DCR/NBC), and mentor junior architects.',
    mandatorySkills: ['AutoCAD', 'Revit BIM', 'Design Leadership', 'NBC / DCR Codes', 'Client Coordination'],
    preferredSkills: ['Rhino 3D', 'Grasshopper', 'LEED / IGBC', 'Contract Administration'],
  },
  {
    title: 'Associate Architect',
    department: 'Architecture',
    minExp: 8,
    maxExp: 15,
    description:
      'Direct multiple studio verticals, manage client relationships, oversee project profitability, QA/QC design reviews, and represent INGRAIN Architects in executive design reviews.',
    mandatorySkills: ['Studio Leadership', 'Architectural Detailing', 'Statutory Approvals', 'Project Delivery'],
    preferredSkills: ['BIM Management', 'Urban Design', 'Green Building Certification'],
  },
  {
    title: 'Interior Designer',
    department: 'Interiors',
    minExp: 2,
    maxExp: 6,
    description:
      'Develop spatial layouts, material boards, bespoke joinery details, lighting plans, and site execution coordination for commercial, hospitality, and luxury residential interiors.',
    mandatorySkills: ['AutoCAD', 'SketchUp', '3ds Max', 'Material Finishes', 'Joinery Detailing'],
    preferredSkills: ['V-Ray', 'Corona Renderer', 'BOQ Preparation', 'Lighting Design'],
  },
  {
    title: 'Project Manager',
    department: 'Project Management',
    minExp: 6,
    maxExp: 12,
    description:
      'Own end-to-end project schedules, contractor billing, QA/QC inspections, cost tracking, and client progress reporting across active INGRAIN construction sites.',
    mandatorySkills: ['MS Project / Primavera', 'Site Execution', 'Billing & Reconciliation', 'Vendor Management'],
    preferredSkills: ['AutoCAD', 'RERA Compliance', 'FIDIC Contracts', 'PMP'],
  },
  {
    title: 'Draftsman',
    department: 'CAD & Documentation',
    minExp: 2,
    maxExp: 7,
    description:
      'Prepare accurate architectural, structural coordination, and interior working drawings, municipal submission sets, and as-built documentation under studio standards.',
    mandatorySkills: ['AutoCAD 2D', 'Architectural Drafting', 'GFC Drawings', 'Layer Standards'],
    preferredSkills: ['Revit', 'SketchUp', 'PDF Plotting & Markup'],
  },
  {
    title: 'Business Development Manager',
    department: 'Business Development',
    minExp: 4,
    maxExp: 9,
    description:
      'Build institutional and developer partnerships, lead RFP/RFQ responses, manage client pitches, and expand INGRAIN Architects project pipeline across commercial and civic sectors.',
    mandatorySkills: ['B2B Client Acquisition', 'Proposal Preparation', 'Architecture / Real Estate Network', 'Negotiation'],
    preferredSkills: ['CRM Management', 'Tender Strategy', 'Presentation Design'],
  },
  {
    title: 'Telecaller / Business Promoter',
    department: 'Business Development',
    minExp: 1,
    maxExp: 4,
    description:
      'Conduct structured outbound outreach to developers and corporate clients, qualify project inquiries, schedule studio consultations, and maintain accurate lead logs.',
    mandatorySkills: ['Outbound Calling', 'Lead Qualification', 'English & Hindi Fluency', 'MS Excel'],
    preferredSkills: ['Marathi Fluency', 'CRM Tracking', 'Real Estate Outreach'],
  },
  {
    title: 'Tender Executive',
    department: 'Contracts & Tendering',
    minExp: 3,
    maxExp: 7,
    description:
      'Prepare BOQs, rate analysis, tender documentation, vendor empanelment comparisons, and e-tendering portal submissions for private and government architectural projects.',
    mandatorySkills: ['BOQ & Estimation', 'Rate Analysis', 'E-Tendering Portals', 'MS Excel'],
    preferredSkills: ['AutoCAD Quantity Takeoff', 'CPWD / PWD Norms', 'Contract Clauses'],
  },
  {
    title: 'Office Assistant',
    department: 'Administration',
    minExp: 1,
    maxExp: 5,
    description:
      'Support studio administration, document filing, vendor courier coordination, reception desk management, and day-to-day operational logistics.',
    mandatorySkills: ['MS Office', 'Documentation & Filing', 'Office Coordination', 'Communication'],
    preferredSkills: ['Tally Basics', 'Inventory Tracking', 'Travel Scheduling'],
  },
];

export function initializeDatabase(options: DbOptions): Database.Database {
  fs.mkdirSync(path.dirname(options.dbPath), { recursive: true });
  fs.mkdirSync(options.uploadDir, { recursive: true });

  const db = new Database(options.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  runMigrations(db);
  seedInitialData(db, options.uploadDir, options.seedSampleCandidates ?? true);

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

function seedInitialData(
  db: Database.Database,
  uploadDir: string,
  seedSampleCandidates: boolean
) {
  const now = new Date().toISOString();

  // Default settings
  const defaultSettings: [string, string][] = [
    ['OLLAMA_BASE_URL', process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434'],
    ['OLLAMA_MODEL', process.env.OLLAMA_MODEL || 'llama3.1:8b'],
    ['OLLAMA_TIMEOUT_MS', process.env.OLLAMA_TIMEOUT_MS || '120000'],
    ['AUTO_AI_ON_UPLOAD', 'true'],
    ['DUPLICATE_WARNING_ENABLED', 'true'],
    ['BACKUP_RETENTION_DAYS', '30'],
  ];

  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)'
  );
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v, now);
  }

  // Seed default Admin & HR User if none exist
  const userCount = (
    db.prepare('SELECT COUNT(*) as c FROM hr_users').get() as { c: number }
  ).c;

  let adminId = 1;
  let hrId = 2;

  if (userCount === 0) {
    const insertUser = db.prepare(
      `INSERT INTO hr_users (full_name, email, password_hash, role, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    );
    const adminInfo = insertUser.run(
      'Rohan Kulkarni',
      'admin@ingrainarchitects.com',
      hashPassword('IngrainAdmin@2026'),
      'admin',
      now,
      now
    );
    adminId = Number(adminInfo.lastInsertRowid);

    const hrInfo = insertUser.run(
      'Meera Deshmukh',
      'hr@ingrainarchitects.com',
      hashPassword('HR@ingrain2026'),
      'hr_user',
      now,
      now
    );
    hrId = Number(hrInfo.lastInsertRowid);
  } else {
    // Migrate existing databases that still have the previous default HR password
    const existingHr = db
      .prepare('SELECT id, password_hash FROM hr_users WHERE email = ?')
      .get('hr@ingrainarchitects.com') as { id: number; password_hash: string } | undefined;
    if (existingHr && verifyPassword('IngrainHR@2026', existingHr.password_hash)) {
      db.prepare('UPDATE hr_users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
        hashPassword('HR@ingrain2026'),
        now,
        existingHr.id
      );
    }
  }

  // Seed 10 initial INGRAIN Architects job positions
  const posCount = (
    db.prepare('SELECT COUNT(*) as c FROM job_positions').get() as { c: number }
  ).c;

  const positionIds = new Map<string, number>();
  if (posCount === 0) {
    const insertPos = db.prepare(
      `INSERT INTO job_positions (
        title, department, min_experience_years, max_experience_years,
        description, mandatory_skills, preferred_skills, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    );
    for (const pos of DEFAULT_POSITIONS) {
      const info = insertPos.run(
        pos.title,
        pos.department,
        pos.minExp,
        pos.maxExp,
        pos.description,
        JSON.stringify(pos.mandatorySkills),
        JSON.stringify(pos.preferredSkills),
        now,
        now
      );
      positionIds.set(pos.title, Number(info.lastInsertRowid));
    }
  } else {
    const existing = db.prepare('SELECT id, title FROM job_positions').all() as {
      id: number;
      title: string;
    }[];
    existing.forEach((p) => positionIds.set(p.title, p.id));
  }

  // Seed initial realistic pilot applications ONLY on a brand-new empty DB
  const candCount = (
    db.prepare('SELECT COUNT(*) as c FROM candidates').get() as { c: number }
  ).c;

  if (candCount === 0 && seedSampleCandidates) {
    const today = new Date();
    const daysAgo = (d: number) => {
      const dt = new Date(today.getTime() - d * 86400000);
      return dt.toISOString();
    };
    const daysAhead = (d: number, hour: number) => {
      const dt = new Date(today.getTime() + d * 86400000);
      dt.setHours(hour, 30, 0, 0);
      return dt.toISOString();
    };

    const seedEntries = [
      {
        fullName: 'Ananya Deshpande',
        position: 'Senior Architect',
        city: 'Mumbai',
        state: 'Maharashtra',
        pinCode: '400050',
        mobile: '9820411820',
        email: 'ananya.deshpande@archmail.in',
        expYears: 6,
        expMonths: 4,
        currentSalary: 92000,
        expectedSalary: 115000,
        noticePeriod: '30 Days',
        portfolioLink: 'https://www.behance.net/ananya-deshpande-arch',
        status: 'Interview Scheduled',
        submittedAt: daysAgo(2),
        notes: 'Strong residential high-rise & IGBC green building background in Mumbai MMR.',
        hrRemarks: 'Portfolio demonstrates solid GFC detailing and BMC approval coordination.',
        resumeLines: [
          'ANANYA DESHPANDE — SENIOR ARCHITECT (COA Registered)',
          'Location: Bandra West, Mumbai, Maharashtra 400050 | Mobile: +91 98204 11820',
          'Email: ananya.deshpande@archmail.in',
          'PROFESSIONAL SUMMARY',
          'Senior Architect with 6.3 years of experience leading mixed-use and residential towers in Mumbai.',
          'EMPLOYMENT HISTORY',
          'Senior Architect, Studio Vastushilp Associates, Mumbai (2022 - Present)',
          '- Led architectural GFC packages and Revit BIM coordination for 32-storey residential tower.',
          '- Coordinated municipal DCR 2034 compliance, fire NOC, and structural consultants.',
          'Project Architect, Kalpak Design Studio, Pune (2020 - 2022)',
          '- Designed institutional campus blocks and prepared tender drawings for 1.8 lakh sq.ft.',
          'EDUCATION: B.Arch, Sir J.J. College of Architecture, Mumbai (2019)',
          'SKILLS & SOFTWARE: AutoCAD, Revit BIM, SketchUp, Lumion, Adobe Photoshop, NBC & DCPR 2034',
          'CERTIFICATIONS: COA Registered Architect, IGBC Accredited Professional',
        ],
        interview: {
          type: 'Physical',
          scheduledAt: daysAhead(2, 11),
          interviewer: 'Ar. Siddharth Rao (Principal Architect)',
          remarks: 'Bring printed A3 GFC working drawing sheet sample.',
        },
        aiAnalysis: {
          status: 'Completed',
          summary:
            'Ananya Deshpande is a COA-registered Senior Architect with over 6 years of experience across Mumbai and Pune architectural practices. Her resume documents end-to-end leadership on high-rise residential GFC packages, Revit BIM coordination, and DCPR 2034 municipal compliance at Studio Vastushilp Associates, following institutional project delivery at Kalpak Design Studio. Holding a B.Arch from Sir J.J. College of Architecture and IGBC AP certification, her documented technical proficiencies align with the Senior Architect role requirements. HR should verify project team size and direct client presentation scope during the scheduled interview.',
          extracted: {
            candidateName: 'Ananya Deshpande',
            currentJobTitle: 'Senior Architect',
            totalExperience: '6.3 years',
            previousCompanies: ['Studio Vastushilp Associates', 'Kalpak Design Studio'],
            education: ['B.Arch, Sir J.J. College of Architecture, Mumbai (2019)'],
            qualifications: ['B.Arch', 'COA Registered Architect'],
            technicalSkills: ['GFC Working Drawings', 'DCPR 2034 Compliance', 'Consultant Coordination', 'Tender Drawings'],
            softwareKnowledge: ['AutoCAD', 'Revit BIM', 'SketchUp', 'Lumion', 'Adobe Photoshop'],
            relevantProjectExperience: [
              '32-storey residential tower GFC and Revit BIM coordination',
              '1.8 lakh sq.ft institutional campus tender package',
            ],
            employmentHistory: [
              'Senior Architect — Studio Vastushilp Associates (2022–Present)',
              'Project Architect — Kalpak Design Studio (2020–2022)',
            ],
            certifications: ['COA Registration', 'IGBC Accredited Professional'],
          },
          jobRelevant:
            'Directly matches Senior Architect responsibilities in leading studio documentation, Revit BIM workflows, statutory NBC/DCPR coordination, and multi-consultant management.',
          strengths: [
            'Documented Revit BIM and GFC package ownership on high-rise towers.',
            'Direct familiarity with Mumbai DCPR 2034 statutory approvals.',
            'Holds both COA registration and IGBC Accredited Professional credential.',
          ],
          verification: [
            'Confirm size of junior architect team directly supervised at Studio Vastushilp.',
            'Verify brief 2019–2020 post-graduation internship or early work timeline.',
            'Confirm current monthly gross payslip and exact 30-day notice buy-out flexibility.',
          ],
          questions: [
            'Walk us through a complex DCPR 2034 compliance challenge you resolved on the 32-storey tower.',
            'How do you structure Revit BIM clash detection reviews with structural and MEP consultants?',
            'What QA/QC checklist do you enforce before releasing GFC drawings to site?',
            'Describe a time a site constraint forced a major design revision during construction.',
            'How did IGBC sustainability requirements influence facade and material specifications on your projects?',
            'How do you mentor junior architects on detailing standards and timelines?',
          ],
        },
      },
      {
        fullName: 'Siddheshwar Patil',
        position: 'Project Manager',
        city: 'Pune',
        state: 'Maharashtra',
        pinCode: '411004',
        mobile: '9765432109',
        email: 'siddhesh.patil.pm@gmail.com',
        expYears: 8,
        expMonths: 6,
        currentSalary: 105000,
        expectedSalary: 125000,
        noticePeriod: '45 Days',
        portfolioLink: '',
        status: 'Shortlisted',
        submittedAt: daysAgo(5),
        notes: 'Managed commercial fit-outs and RCC commercial towers in Pune & Navi Mumbai.',
        hrRemarks: 'Shortlisted after initial telephonic screening; ready for technical round.',
        resumeLines: [
          'SIDDHESHWAR PATIL — PROJECT MANAGER (CIVIL & ARCHITECTURE EXECUTION)',
          'Location: Shivajinagar, Pune, Maharashtra 411004 | Phone: +91 97654 32109',
          'Email: siddhesh.patil.pm@gmail.com',
          'EXPERIENCE: 8.5 Years in site execution, contractor billing, and Primavera scheduling.',
          'Project Manager, Horizon Buildcon Pvt. Ltd., Pune (2021 - Present)',
          '- Managed 2.4 lakh sq.ft commercial IT office building delivery and vendor billing reconciliation.',
          'Assistant Project Manager, Sahyadri Infra Developers, Navi Mumbai (2018 - 2021)',
          '- Supervised QA/QC checklists, RERA milestone reporting, and MEP coordination.',
          'EDUCATION: B.E. Civil Engineering, COEP Pune (2017)',
          'TOOLS: Primavera P6, MS Project, AutoCAD, MS Excel, SAP MM',
        ],
        aiAnalysis: {
          status: 'Completed',
          summary:
            'Siddheshwar Patil brings 8.5 years of civil and commercial project management experience across Pune and Navi Mumbai. Currently a Project Manager at Horizon Buildcon Pvt. Ltd., he oversees delivery of a 2.4 lakh sq.ft commercial development, contractor billing reconciliation, and Primavera P6 scheduling. Previously at Sahyadri Infra Developers, he handled QA/QC inspections and RERA milestone compliance. With a B.E. in Civil Engineering from COEP Pune, his execution credentials align well with INGRAIN Architects Project Manager scope.',
          extracted: {
            candidateName: 'Siddheshwar Patil',
            currentJobTitle: 'Project Manager',
            totalExperience: '8.5 years',
            previousCompanies: ['Horizon Buildcon Pvt. Ltd.', 'Sahyadri Infra Developers'],
            education: ['B.E. Civil Engineering, COEP Pune (2017)'],
            qualifications: ['B.E. Civil Engineering'],
            technicalSkills: ['Site Execution', 'Billing & Reconciliation', 'QA/QC Inspections', 'RERA Reporting'],
            softwareKnowledge: ['Primavera P6', 'MS Project', 'AutoCAD', 'MS Excel', 'SAP MM'],
            relevantProjectExperience: ['2.4 lakh sq.ft commercial IT office building delivery'],
            employmentHistory: [
              'Project Manager — Horizon Buildcon Pvt. Ltd. (2021–Present)',
              'Assistant Project Manager — Sahyadri Infra Developers (2018–2021)',
            ],
            certifications: [],
          },
          jobRelevant:
            'Strong match on site execution, contractor billing reconciliation, Primavera P6 scheduling, and RERA compliance required for INGRAIN construction oversight.',
          strengths: [
            'Proven ownership of a 2.4 lakh sq.ft commercial build schedule and billing.',
            'Hands-on Primavera P6 and MS Project tracking experience.',
            'Familiarity with RERA compliance and multi-vendor site coordination.',
          ],
          verification: [
            'Verify whether candidate is open to relocating or travelling frequently to Mumbai sites.',
            'Check 2017–2018 initial career period after B.E. graduation.',
            'Confirm whether PMP or formal contract administration certification is held.',
          ],
          questions: [
            'How do you reconcile contractor RA bills when site measurements diverge from BOQ estimates?',
            'Share an example of recovering a delayed critical-path milestone using Primavera P6.',
            'How do you bridge architectural design intent with on-site contractor value engineering?',
            'What QA/QC documentation protocol do you establish for finishing works?',
            'How do you manage client progress reporting when material procurement slips?',
          ],
        },
      },
      {
        fullName: 'Riya Chatterjee',
        position: 'Interior Designer',
        city: 'Thane',
        state: 'Maharashtra',
        pinCode: '400607',
        mobile: '9819204561',
        email: 'riya.chatterjee.id@gmail.com',
        expYears: 3,
        expMonths: 8,
        currentSalary: 52000,
        expectedSalary: 68000,
        noticePeriod: '15 Days',
        portfolioLink: 'https://www.behance.net/riya-interiors',
        status: 'Selected',
        submittedAt: daysAgo(12),
        notes: 'Hospitality and boutique commercial interior specialist.',
        hrRemarks: 'Final studio panel approved offer terms; preparing offer letter.',
        resumeLines: [
          'RIYA CHATTERJEE — INTERIOR DESIGNER',
          'Thane West, Maharashtra 400607 | +91 98192 04561 | riya.chatterjee.id@gmail.com',
          'EXPERIENCE: 3 years 8 months in luxury residential and boutique commercial interiors.',
          'Interior Designer, Atelier Kora Design, Mumbai (2023 - Present)',
          '- Created bespoke millwork/joinery details, lighting layouts, and BOQs for 6 turnkey projects.',
          'Junior Interior Designer, Studio Forma, Thane (2022 - 2023)',
          'EDUCATION: B.Des Interior Design, Rachana Sansad, Mumbai (2022)',
          'SOFTWARE: AutoCAD, SketchUp, 3ds Max, V-Ray, Corona Renderer, Photoshop',
        ],
        interview: {
          type: 'Video Call',
          scheduledAt: daysAgo(3),
          interviewer: 'Ar. Nidhi Shah (Head of Interiors)',
          remarks: 'Portfolio walkthrough and joinery detailing assessment.',
          feedback: 'Exceptional material sensibility, clean AutoCAD joinery details, clear communication.',
          outcome: 'Completed',
        },
      },
      {
        fullName: 'Karan Malhotra',
        position: 'Junior Architect',
        city: 'Mumbai',
        state: 'Maharashtra',
        pinCode: '400053',
        mobile: '9833019482',
        email: 'karan.malhotra.arch@outlook.com',
        expYears: 1,
        expMonths: 6,
        currentSalary: 32000,
        expectedSalary: 42000,
        noticePeriod: 'Immediate Joining',
        portfolioLink: 'https://drive.google.com/drive/folders/karan-arch-portfolio',
        status: 'New',
        submittedAt: daysAgo(0),
        notes: 'Fresh studio experience in residential interiors and GFC drafting.',
        hrRemarks: '',
        resumeLines: [
          'KARAN MALHOTRA — JUNIOR ARCHITECT',
          'Andheri West, Mumbai 400053 | +91 98330 19482 | karan.malhotra.arch@outlook.com',
          'EXPERIENCE: 1.5 Years',
          'Junior Architect, Morpho Design Collective, Mumbai (2025 - Present)',
          '- Assisted in working drawings, toilet & staircase detailing, and 3D SketchUp models.',
          'Architectural Intern, Studio Linear, Ahmedabad (2024)',
          'EDUCATION: B.Arch, Rizvi College of Architecture, Mumbai (2025)',
          'SOFTWARE: AutoCAD, Revit, SketchUp, Lumion, Enscape, Adobe InDesign',
        ],
      },
      {
        fullName: 'Prashant Jadhav',
        position: 'Draftsman',
        city: 'Navi Mumbai',
        state: 'Maharashtra',
        pinCode: '400703',
        mobile: '9867541122',
        email: 'prashant.jadhav.cad@gmail.com',
        expYears: 5,
        expMonths: 0,
        currentSalary: 45000,
        expectedSalary: 56000,
        noticePeriod: '30 Days',
        portfolioLink: '',
        status: 'HR Screening',
        submittedAt: daysAgo(1),
        notes: 'Extensive AutoCAD municipal submission and GFC working drawing experience.',
        hrRemarks: 'Checking AutoCAD test availability for Thursday.',
        resumeLines: [
          'PRASHANT JADHAV — SENIOR ARCHITECTURAL DRAFTSMAN',
          'Vashi, Navi Mumbai 400703 | +91 98675 41122',
          'EXPERIENCE: 5 Years in Architectural CAD Documentation',
          'CAD Draftsman, Deshmukh & Associates, Navi Mumbai (2021 - Present)',
          '- Prepared CIDCO municipal approval drawings, working drawings, and electrical/plumbing layouts.',
          'EDUCATION: Diploma in Architectural Assistantship, MSBTE (2020)',
          'SKILLS: AutoCAD 2D, Revit Architecture, Layer Management, Plotting Standards',
        ],
      },
      {
        fullName: 'Sneha Iyer',
        position: 'Tender Executive',
        city: 'Mumbai',
        state: 'Maharashtra',
        pinCode: '400028',
        mobile: '9920876543',
        email: 'sneha.iyer.qs@gmail.com',
        expYears: 4,
        expMonths: 2,
        currentSalary: 58000,
        expectedSalary: 72000,
        noticePeriod: '30 Days',
        portfolioLink: '',
        status: 'Hired',
        submittedAt: daysAgo(28),
        notes: 'Joined Contracts & Tendering desk after successful rate analysis assessment.',
        hrRemarks: 'Joined on 2nd of this month. Onboarding complete.',
        resumeLines: [
          'SNEHA IYER — QUANTITY SURVEYOR & TENDER EXECUTIVE',
          'Dadar West, Mumbai 400028 | +91 99208 76543',
          'EXPERIENCE: 4.2 Years in BOQ estimation, rate analysis, and CPWD e-tendering.',
          'Tender Executive, Apex PMC Consultants, Mumbai (2022 - 2026)',
          'EDUCATION: B.Tech Civil Engineering, VJTI Mumbai (2022)',
          'SKILLS: BOQ Preparation, Rate Analysis, AutoCAD Takeoff, MS Excel, E-Tendering',
        ],
      },
      {
        fullName: 'Vikramaditya Joshi',
        position: 'Associate Architect',
        city: 'Bengaluru',
        state: 'Karnataka',
        pinCode: '560038',
        mobile: '9845123490',
        email: 'vikram.joshi.arch@gmail.com',
        expYears: 10,
        expMonths: 3,
        currentSalary: 145000,
        expectedSalary: 175000,
        noticePeriod: '60 Days',
        portfolioLink: 'https://vikramjoshi-architecture.in',
        status: 'Interview Scheduled',
        submittedAt: daysAgo(8),
        notes: 'Open to relocating back to Mumbai. Led commercial campuses up to 6 lakh sq.ft.',
        hrRemarks: 'Principal review scheduled via Video Call.',
        resumeLines: [
          'VIKRAMADITYA JOSHI — ASSOCIATE ARCHITECT',
          'Indiranagar, Bengaluru 560038 | +91 98451 23490 | vikram.joshi.arch@gmail.com',
          'EXPERIENCE: 10+ Years in commercial, civic, and mixed-use architecture.',
          'Associate Architect, Studio Meridian, Bengaluru (2020 - Present)',
          '- Managed 14-member design team across 6 lakh sq.ft commercial tech campus.',
          'Senior Architect, Urban Frame Architects, Mumbai (2016 - 2020)',
          'EDUCATION: M.Arch Urban Design, CEPT University (2016) | B.Arch, Rachana Sansad (2014)',
          'SKILLS: Studio Leadership, BIM Strategy, Rhino 3D, Revit, Contract Administration',
        ],
        interview: {
          type: 'Video Call',
          scheduledAt: daysAhead(1, 15),
          interviewer: 'Ar. Siddharth Rao & Rohan Kulkarni',
          remarks: 'Leadership & studio operations round.',
        },
      },
      {
        fullName: 'Neha Sawant',
        position: 'Business Development Manager',
        city: 'Mumbai',
        state: 'Maharashtra',
        pinCode: '400013',
        mobile: '9821556789',
        email: 'neha.sawant.bd@gmail.com',
        expYears: 5,
        expMonths: 9,
        currentSalary: 78000,
        expectedSalary: 95000,
        noticePeriod: '30 Days',
        portfolioLink: '',
        status: 'Shortlisted',
        submittedAt: daysAgo(35),
        notes: 'Strong developer network across Mumbai & Pune real estate firms.',
        hrRemarks: 'Shortlisted by management for pitch presentation round.',
        resumeLines: [
          'NEHA SAWANT — BUSINESS DEVELOPMENT MANAGER (ARCHITECTURE & DESIGN)',
          'Lower Parel, Mumbai 400013 | +91 98215 556789',
          'EXPERIENCE: 5.75 Years in B2B design consultancy sales and RFP proposals.',
          'BD Manager, DesignEdge Consultants, Mumbai (2022 - Present)',
          'EDUCATION: MBA Marketing, NMIMS Mumbai (2020)',
          'SKILLS: Client Acquisition, RFP Responses, Commercial Real Estate Network, CRM',
        ],
      },
    ];

    const tx = db.transaction(() => {
      for (const item of seedEntries) {
        const positionId = positionIds.get(item.position) || 1;
        const code = generateNextCandidateCode(db, new Date(item.submittedAt));
        const normMobile = normalizeIndianMobile(item.mobile);

        const candInfo = db
          .prepare(
            `INSERT INTO candidates (
              candidate_code, full_name, normalized_mobile, contact_number, email,
              city, state, pin_code, total_experience_years, total_experience_months,
              current_monthly_salary_inr, expected_monthly_salary_inr,
              notice_period, custom_notice_period, portfolio_link, additional_notes,
              consent_given, consent_timestamp, source, is_draft, is_archived,
              created_by_user_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 1, ?, 'hr_entry', 0, 0, ?, ?, ?)`
          )
          .run(
            code,
            item.fullName,
            normMobile,
            item.mobile,
            item.email,
            item.city,
            item.state,
            item.pinCode,
            item.expYears,
            item.expMonths,
            item.currentSalary,
            item.expectedSalary,
            item.noticePeriod,
            item.portfolioLink,
            item.notes,
            item.submittedAt,
            hrId,
            item.submittedAt,
            item.submittedAt
          );
        const candidateId = Number(candInfo.lastInsertRowid);

        const appInfo = db
          .prepare(
            `INSERT INTO applications (
              candidate_id, position_id, status, internal_hr_remarks, submitted_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            candidateId,
            positionId,
            item.status,
            item.hrRemarks,
            item.submittedAt,
            item.submittedAt
          );
        const applicationId = Number(appInfo.lastInsertRowid);

        // Status history
        db.prepare(
          `INSERT INTO candidate_status_history (
            candidate_id, application_id, previous_status, new_status,
            changed_by_user_id, changed_by_name, remarks, changed_at
          ) VALUES (?, ?, NULL, 'New', ?, 'Meera Deshmukh', 'Application registered in iResume', ?)`
        ).run(candidateId, applicationId, hrId, item.submittedAt);

        if (item.status !== 'New') {
          db.prepare(
            `INSERT INTO candidate_status_history (
              candidate_id, application_id, previous_status, new_status,
              changed_by_user_id, changed_by_name, remarks, changed_at
            ) VALUES (?, ?, 'New', ?, ?, 'Rohan Kulkarni', ?, ?)`
          ).run(
            candidateId,
            applicationId,
            item.status,
            adminId,
            item.hrRemarks || `Moved to ${item.status}`,
            item.submittedAt
          );
        }

        // Write real PDF resume to protected storage/uploads
        const pdfBuffer = buildSimplePdfBuffer(item.resumeLines);
        const storedFilename = `${crypto.randomUUID()}.pdf`;
        fs.writeFileSync(path.join(uploadDir, storedFilename), pdfBuffer);
        const hash = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
        const originalFilename = `${item.fullName.replace(/\s+/g, '_')}_Resume.pdf`;
        const extractedText = item.resumeLines.join('\n');

        const docInfo = db
          .prepare(
            `INSERT INTO candidate_documents (
              candidate_id, doc_type, original_filename, stored_filename, mime_type,
              size_bytes, sha256_hash, extracted_text, extraction_status, uploaded_by_user_id, uploaded_at
            ) VALUES (?, 'resume', ?, ?, 'application/pdf', ?, ?, ?, 'completed', ?, ?)`
          )
          .run(
            candidateId,
            originalFilename,
            storedFilename,
            pdfBuffer.length,
            hash,
            extractedText,
            hrId,
            item.submittedAt
          );
        const documentId = Number(docInfo.lastInsertRowid);

        if (item.aiAnalysis) {
          db.prepare(
            `INSERT INTO resume_ai_analyses (
              candidate_id, application_id, document_id, status, model_name, ollama_base_url,
              professional_summary, extracted_info_json, job_relevant_experience,
              key_strengths_json, verification_items_json, interview_questions_json,
              discrepancies_json, ai_limitations_note, attempts, created_at, completed_at, updated_at
            ) VALUES (?, ?, ?, 'Completed', 'llama3.1:8b', 'http://127.0.0.1:11434', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
          ).run(
            candidateId,
            applicationId,
            documentId,
            item.aiAnalysis.summary,
            JSON.stringify(item.aiAnalysis.extracted),
            item.aiAnalysis.jobRelevant,
            JSON.stringify(item.aiAnalysis.strengths),
            JSON.stringify(item.aiAnalysis.verification),
            JSON.stringify(item.aiAnalysis.questions),
            JSON.stringify([
              {
                field: 'Candidate Name',
                submittedValue: item.fullName,
                resumeValue: item.aiAnalysis.extracted.candidateName,
                status: 'match',
                note: 'Name matches submitted application.',
              },
              {
                field: 'Total Work Experience',
                submittedValue: `${item.expYears} yrs ${item.expMonths} mos`,
                resumeValue: item.aiAnalysis.extracted.totalExperience,
                status: 'match',
                note: 'Submitted experience aligns closely with resume.',
              },
            ]),
            'AI output is generated strictly as a recruitment decision-support aid using local Ollama. Extracted facts reflect text found in the uploaded resume; interpretations require HR verification. No automated rejection, shortlisting, or hiring decision has been made.',
            item.submittedAt,
            item.submittedAt,
            item.submittedAt
          );
        }

        if (item.interview) {
          db.prepare(
            `INSERT INTO interviews (
              candidate_id, application_id, interview_type, scheduled_at, interviewer_name,
              remarks, feedback, outcome, is_followup, created_by_user_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
          ).run(
            candidateId,
            applicationId,
            item.interview.type,
            item.interview.scheduledAt,
            item.interview.interviewer,
            item.interview.remarks,
            item.interview.feedback || '',
            item.interview.outcome || 'Scheduled',
            adminId,
            item.submittedAt,
            item.submittedAt
          );
        }
      }

      logAudit(db, {
        userId: adminId,
        userName: 'Rohan Kulkarni',
        userRole: 'admin',
        action: 'SYSTEM_INITIALIZED',
        entityType: 'system',
        details: { positionsSeeded: DEFAULT_POSITIONS.length, pilotCandidates: seedEntries.length },
      });
    });
    tx();
  }
}
