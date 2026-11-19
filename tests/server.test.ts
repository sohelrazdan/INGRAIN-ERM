import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server/app';
import { buildSimplePdfBuffer } from '../src/server/extractor';

async function startTestContext() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingrain-iresume-test-'));
  const dbPath = path.join(tmpDir, 'data', 'test.db');
  const uploadDir = path.join(tmpDir, 'uploads');
  const backupDir = path.join(tmpDir, 'backups');

  const { app, db, aiWorker } = createApp({
    dbPath,
    uploadDir,
    backupDir,
    jwtSecret: 'test-jwt-secret-key',
    seedSampleCandidates: false,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    db,
    aiWorker,
    tmpDir,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function loginAs(baseUrl: string, email: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200);
  const data = (await res.json()) as { token: string };
  return data.token;
}

test('Full iResume API workflow: RBAC, submissions, duplicate warning, uploads, Ollama AI + retry, interviews, exports, and backups', async () => {
  const ctx = await startTestContext();

  // Start a mock local Ollama HTTP server for deterministic local API testing
  let ollamaOnline = true;
  const mockOllama = http.createServer((req, res) => {
    if (!ollamaOnline) {
      res.statusCode = 503;
      res.end('Ollama offline');
      return;
    }
    if (req.url === '/api/tags') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ models: [{ name: 'llama3.1:8b' }] }));
      return;
    }
    if (req.url === '/api/chat' && req.method === 'POST') {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          message: {
            content: JSON.stringify({
              professionalSummary:
                'Vikram Kulkarni is an architect with 4 years of documented experience in AutoCAD GFC sets, Revit BIM modeling, and residential site coordination across Pune and Mumbai.',
              extractedInfo: {
                candidateName: 'Vikram Kulkarni',
                currentJobTitle: 'Architect',
                totalExperience: '4 years',
                previousCompanies: ['Deccan Design Studio'],
                education: ['B.Arch, Pune University'],
                qualifications: ['B.Arch'],
                technicalSkills: ['AutoCAD', 'Revit BIM', 'Working Drawings'],
                softwareKnowledge: ['AutoCAD', 'Revit', 'SketchUp'],
                relevantProjectExperience: ['22-storey residential tower working drawings'],
                employmentHistory: ['Architect — Deccan Design Studio (2022–Present)'],
                certifications: ['COA Registered'],
              },
              jobRelevantExperience:
                'Strong alignment with Junior/Senior Architect studio working drawings and Revit BIM workflows.',
              keyStrengths: ['Documented Revit BIM and GFC working drawing production.'],
              verificationItems: ['Confirm notice period flexibility during HR screening.'],
              interviewQuestions: [
                'Walk us through your GFC drawing checking workflow.',
                'How do you structure Revit families for architectural interiors?',
                'Describe a site coordination issue resolved via drawing revision.',
                'What municipal DCR norms have you worked with?',
                'How do you manage tight submission deadlines?',
              ],
            }),
          },
        })
      );
      return;
    }
    res.statusCode = 404;
    res.end();
  });

  await new Promise<void>((resolve) => mockOllama.listen(0, '127.0.0.1', () => resolve()));
  const ollamaPort = (mockOllama.address() as AddressInfo).port;
  const mockOllamaUrl = `http://127.0.0.1:${ollamaPort}`;

  try {
    // 1. Health check works without auth and does NOT expose internal Ollama endpoints
    const healthRes = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { status: string; database: string; ollama?: unknown };
    assert.equal(health.status, 'ok');
    assert.equal(health.database, 'connected');
    assert.equal(health.ollama, undefined);

    // 2. Unauthenticated session check returns 200 { user: null }, protected endpoints reject (401)
    const unauthSession = await fetch(`${ctx.baseUrl}/api/auth/session`);
    assert.equal(unauthSession.status, 200);
    const unauthSessionData = (await unauthSession.json()) as { user: unknown };
    assert.equal(unauthSessionData.user, null);

    const unauthCandidates = await fetch(`${ctx.baseUrl}/api/candidates`);
    assert.equal(unauthCandidates.status, 401);

    // 3. RBAC & Bearer-only auth (without cookies): HR User cannot access Admin-only routes (403)
    const hrToken = await loginAs(ctx.baseUrl, 'hr@ingrainarchitects.com', 'HR@ingrain2026');
    const adminToken = await loginAs(
      ctx.baseUrl,
      'admin@ingrainarchitects.com',
      'IngrainAdmin@2026'
    );

    const bearerSession = await fetch(`${ctx.baseUrl}/api/auth/session`, {
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    assert.equal(bearerSession.status, 200);
    const bearerSessionData = (await bearerSession.json()) as { user: { email: string } | null };
    assert.equal(bearerSessionData.user?.email, 'hr@ingrainarchitects.com');

    const aiListRes = await fetch(`${ctx.baseUrl}/api/ai/analyses`, {
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    assert.equal(aiListRes.status, 200);

    const hrUsersAttempt = await fetch(`${ctx.baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    assert.equal(hrUsersAttempt.status, 403);

    const adminSettingsUpdate = await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        ollamaBaseUrl: mockOllamaUrl,
        ollamaModel: 'llama3.1:8b',
        ollamaTimeoutMs: 15000,
        autoAiOnUpload: false,
        duplicateWarningEnabled: true,
        backupRetentionDays: 30,
      }),
    });
    assert.equal(adminSettingsUpdate.status, 200);

    // 4. Test Ollama connection via backend endpoint
    const testOllamaRes = await fetch(`${ctx.baseUrl}/api/settings/ollama/test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(testOllamaRes.status, 200);
    const ollamaInfo = (await testOllamaRes.json()) as { reachable: boolean; models: string[] };
    assert.equal(ollamaInfo.reachable, true);
    assert.deepEqual(ollamaInfo.models, ['llama3.1:8b']);

    // 5. Submit Candidate via HR with valid PDF resume
    const validPdf = buildSimplePdfBuffer([
      'VIKRAM KULKARNI — ARCHITECT',
      'Location: Pune, Maharashtra | Mobile: +91 98220 77889',
      'Experience: 4 Years at Deccan Design Studio working on AutoCAD, Revit BIM, and 22-storey GFC drawings.',
      'Education: B.Arch, Pune University. COA Registered Architect.',
    ]);

    const form = new FormData();
    form.append('fullName', 'Vikram Kulkarni');
    form.append('positionId', '1');
    form.append('city', 'Pune');
    form.append('state', 'Maharashtra');
    form.append('pinCode', '411004');
    form.append('contactNumber', '+91 98220 77889');
    form.append('email', 'vikram.kulkarni@arch.in');
    form.append('totalExperienceYears', '4');
    form.append('totalExperienceMonths', '0');
    form.append('currentMonthlySalaryInr', '60000');
    form.append('expectedMonthlySalaryInr', '78000');
    form.append('noticePeriod', '30 Days');
    form.append('consentGiven', 'true');
    form.append('resume', new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }), 'Vikram_Resume.pdf');

    const createRes = await fetch(`${ctx.baseUrl}/api/candidates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
      body: form,
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as {
      message: string;
      candidateCode: string;
      candidateId: number;
    };
    assert.equal(created.message, 'Candidate successfully added to INGRAIN Resume Management System.');
    assert.match(created.candidateCode, /^ING-HR-\d{4}-0001$/);

    // 6. Duplicate detection warns with 409 instead of silently overwriting
    const dupForm = new FormData();
    dupForm.append('fullName', 'Vikram Kulkarni');
    dupForm.append('positionId', '1');
    dupForm.append('city', 'Pune');
    dupForm.append('state', 'Maharashtra');
    dupForm.append('contactNumber', '9822077889');
    dupForm.append('email', 'vikram.kulkarni@arch.in');
    dupForm.append('noticePeriod', '30 Days');
    dupForm.append('consentGiven', 'true');
    dupForm.append('resume', new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }), 'Vikram_Dup.pdf');

    const dupRes = await fetch(`${ctx.baseUrl}/api/candidates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
      body: dupForm,
    });
    assert.equal(dupRes.status, 409);

    // 7. Reject spoofed non-PDF file masquerading as .pdf
    const badForm = new FormData();
    badForm.append('fullName', 'Bad Upload Test');
    badForm.append('positionId', '1');
    badForm.append('city', 'Mumbai');
    badForm.append('state', 'Maharashtra');
    badForm.append('contactNumber', '9811122233');
    badForm.append('noticePeriod', '15 Days');
    badForm.append('consentGiven', 'true');
    badForm.append(
      'resume',
      new Blob([Buffer.from('NOT A REAL PDF FILE')], { type: 'application/pdf' }),
      'fake.pdf'
    );
    const badUploadRes = await fetch(`${ctx.baseUrl}/api/candidates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
      body: badForm,
    });
    assert.equal(badUploadRes.status, 400);

    // 8. Trigger local Ollama AI summary while Ollama is offline -> Failed, then bring online & retry -> Completed
    ollamaOnline = false;
    const failedAiRes = await fetch(
      `${ctx.baseUrl}/api/candidates/${created.candidateId}/ai/analyze?sync=1`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${hrToken}` },
      }
    );
    assert.equal(failedAiRes.status, 202);
    const failedAiData = (await failedAiRes.json()) as { analysis: { status: string } };
    assert.equal(failedAiData.analysis.status, 'Failed');

    ollamaOnline = true;
    const okAiRes = await fetch(
      `${ctx.baseUrl}/api/candidates/${created.candidateId}/ai/analyze?sync=1`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${hrToken}` },
      }
    );
    assert.equal(okAiRes.status, 202);
    const okAiData = (await okAiRes.json()) as {
      analysis: { status: string; professionalSummary: string; interviewQuestions: string[] };
    };
    assert.equal(okAiData.analysis.status, 'Completed');
    assert.ok(okAiData.analysis.professionalSummary.includes('Vikram Kulkarni'));
    assert.equal(okAiData.analysis.interviewQuestions.length, 5);

    // 9. Scanned / empty-text PDF triggers "Manual Review Required" without inventing text
    const emptyTextPdf = buildSimplePdfBuffer(['   ']);
    const scanForm = new FormData();
    scanForm.append('fullName', 'Scanned Resume Candidate');
    scanForm.append('positionId', '1');
    scanForm.append('city', 'Thane');
    scanForm.append('state', 'Maharashtra');
    scanForm.append('contactNumber', '9899001122');
    scanForm.append('noticePeriod', '15 Days');
    scanForm.append('consentGiven', 'true');
    scanForm.append(
      'resume',
      new Blob([new Uint8Array(emptyTextPdf)], { type: 'application/pdf' }),
      'scanned.pdf'
    );
    const scanCreate = await fetch(`${ctx.baseUrl}/api/candidates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
      body: scanForm,
    });
    assert.equal(scanCreate.status, 201);
    const scanCreated = (await scanCreate.json()) as { candidateId: number };
    const scanAiRes = await fetch(
      `${ctx.baseUrl}/api/candidates/${scanCreated.candidateId}/ai/analyze?sync=1`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${hrToken}` },
      }
    );
    const scanAi = (await scanAiRes.json()) as { analysis: { status: string } };
    assert.equal(scanAi.analysis.status, 'Manual Review Required');

    // 10. Public self-submission works without auth and does NOT leak internal IDs
    const pubForm = new FormData();
    pubForm.append('fullName', 'Self Applied Candidate');
    pubForm.append('positionId', '2');
    pubForm.append('city', 'Mumbai');
    pubForm.append('state', 'Maharashtra');
    pubForm.append('contactNumber', '9876543210');
    pubForm.append('noticePeriod', 'Immediate Joining');
    pubForm.append('consentGiven', 'true');
    pubForm.append('resume', new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }), 'self.pdf');
    const pubRes = await fetch(`${ctx.baseUrl}/api/public/apply`, {
      method: 'POST',
      body: pubForm,
    });
    assert.equal(pubRes.status, 201);
    const pubData = (await pubRes.json()) as Record<string, unknown>;
    assert.equal(pubData.candidateId, undefined);
    assert.match(String(pubData.candidateCode), /^ING-HR-\d{4}-0003$/);

    // 11. Status change + interview scheduling record history
    const statusRes = await fetch(`${ctx.baseUrl}/api/candidates/${created.candidateId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hrToken}`,
      },
      body: JSON.stringify({ status: 'Shortlisted', remarks: 'Strong GFC samples' }),
    });
    assert.equal(statusRes.status, 200);

    const ivRes = await fetch(`${ctx.baseUrl}/api/candidates/${created.candidateId}/interviews`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hrToken}`,
      },
      body: JSON.stringify({
        interviewType: 'Video Call',
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
        interviewerName: 'Ar. Siddharth Rao',
        remarks: 'Technical Revit review',
        isFollowup: false,
        updateStatus: true,
      }),
    });
    assert.equal(ivRes.status, 201);

    const detailRes = await fetch(`${ctx.baseUrl}/api/candidates/${created.candidateId}`, {
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    const detail = (await detailRes.json()) as {
      candidate: {
        status: string;
        statusHistory: { newStatus: string }[];
        interviews: { interviewType: string }[];
        documents: { id: number }[];
      };
    };
    assert.equal(detail.candidate.status, 'Interview Scheduled');
    assert.ok(detail.candidate.statusHistory.length >= 3);
    assert.equal(detail.candidate.interviews.length, 1);

    // 12. Authenticated document download works; unauthenticated download rejected
    const docId = detail.candidate.documents[0].id;
    const unauthDownload = await fetch(`${ctx.baseUrl}/api/documents/${docId}/download`);
    assert.equal(unauthDownload.status, 401);
    const authDownload = await fetch(`${ctx.baseUrl}/api/documents/${docId}/download`, {
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    assert.equal(authDownload.status, 200);
    const dlBuf = Buffer.from(await authDownload.arrayBuffer());
    assert.equal(dlBuf.subarray(0, 5).toString('ascii'), '%PDF-');

    // 13. Excel (.xlsx) & CSV exports work
    const csvRes = await fetch(
      `${ctx.baseUrl}/api/reports/export?type=all_candidates&format=csv`,
      { headers: { Authorization: `Bearer ${hrToken}` } }
    );
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('Vikram Kulkarni'));

    const xlsxRes = await fetch(
      `${ctx.baseUrl}/api/reports/export?type=salary_expectations&format=xlsx`,
      { headers: { Authorization: `Bearer ${hrToken}` } }
    );
    assert.equal(xlsxRes.status, 200);
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
    assert.equal(xlsxBuf[0], 0x50); // ZIP / XLSX magic byte P
    assert.equal(xlsxBuf[1], 0x4b); // ZIP / XLSX magic byte K

    // 14. Admin backup creates SQLite snapshot & copies uploads
    const backupRes = await fetch(`${ctx.baseUrl}/api/backups`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(backupRes.status, 201);
    const backupData = (await backupRes.json()) as {
      backup: { dbSizeBytes: number; uploadsCount: number };
    };
    assert.ok(backupData.backup.dbSizeBytes > 0);
    assert.ok(backupData.backup.uploadsCount >= 3);
  } finally {
    await new Promise<void>((resolve) => mockOllama.close(() => resolve()));
    await ctx.close();
  }
});

test('Public submission honeypot spam protection and rate limiting on public apply and login', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingrain-iresume-sec-'));
  const { app, db } = createApp({
    dbPath: path.join(tmpDir, 'data', 'sec.db'),
    uploadDir: path.join(tmpDir, 'uploads'),
    backupDir: path.join(tmpDir, 'backups'),
    jwtSecret: 'test-sec-secret',
    seedSampleCandidates: false,
    publicApplyRateLimitMax: 2,
    loginRateLimitMax: 2,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const validPdf = buildSimplePdfBuffer(['APPLICANT RESUME', 'B.Arch Graduate from Mumbai']);
    const makeForm = (withSpam: boolean) => {
      const fd = new FormData();
      fd.append('fullName', 'Priya Nair');
      fd.append('positionId', '1');
      fd.append('city', 'Mumbai');
      fd.append('state', 'Maharashtra');
      fd.append('contactNumber', '9820198201');
      fd.append('noticePeriod', '30 Days');
      fd.append('consentGiven', 'true');
      if (withSpam) fd.append('companyWebsite', 'https://spam-bot.example');
      fd.append('resume', new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }), 'priya.pdf');
      return fd;
    };

    // 1. Honeypot spam submission is rejected with 400
    const spamRes = await fetch(`${baseUrl}/api/public/apply`, {
      method: 'POST',
      body: makeForm(true),
    });
    assert.equal(spamRes.status, 400);

    // 2. Legitimate public submission succeeds (2nd hit within rate limit window)
    const okRes = await fetch(`${baseUrl}/api/public/apply`, {
      method: 'POST',
      body: makeForm(false),
    });
    assert.equal(okRes.status, 201);

    // 3. Exceeding public apply rate limit returns 429
    const limitedApply = await fetch(`${baseUrl}/api/public/apply`, {
      method: 'POST',
      body: makeForm(false),
    });
    assert.equal(limitedApply.status, 429);

    // 4. Login rate limit returns 429 after max attempts
    const badLogin = () =>
      fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@ingrainarchitects.com', password: 'wrong' }),
      });
    assert.equal((await badLogin()).status, 401);
    assert.equal((await badLogin()).status, 401);
    assert.equal((await badLogin()).status, 429);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
