import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import Database from 'better-sqlite3';
import { createApp } from '../src/server/app';
import { buildSimplePdfBuffer } from '../src/server/extractor';

/**
 * Builds a minimal standards-compliant DOCX (OpenXML ZIP archive, uncompressed STORE method)
 * so `mammoth` extracts real text during automated testing without external fixture files.
 */
function buildMinimalDocxBuffer(paragraphs: string[]): Buffer {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf: Buffer): number => {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };

  const escapeXml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const bodyXml = paragraphs
    .map((p) => `<w:p><w:r><w:t>${escapeXml(p)}</w:t></w:r></w:p>`)
    .join('');

  const files: { name: string; content: Buffer }[] = [
    {
      name: '[Content_Types].xml',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
          `</Types>`,
        'utf8'
      ),
    },
    {
      name: '_rels/.rels',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
          `</Relationships>`,
        'utf8'
      ),
    },
    {
      name: 'word/document.xml',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
          `<w:body>${bodyXml}</w:body></w:document>`,
        'utf8'
      ),
    },
  ];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.content);
    const size = file.content.length;

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    localParts.push(localHeader, file.content);

    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(centralHeader, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + file.content.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

async function startTestContext(existingTmpDir?: string) {
  const tmpDir = existingTmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ingrain-iresume-test-'));
  const dbPath = path.join(tmpDir, 'data', 'test.db');
  const uploadDir = path.join(tmpDir, 'uploads');
  const backupDir = path.join(tmpDir, 'backups');

  const { app, db, aiWorker } = createApp({
    dbPath,
    uploadDir,
    backupDir,
    jwtSecret: 'test-jwt-secret-key',
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  let closed = false;
  return {
    baseUrl,
    db,
    dbPath,
    uploadDir,
    backupDir,
    aiWorker,
    tmpDir,
    close: async (removeFiles = true) => {
      if (closed) return;
      closed = true;
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      if (removeFiles) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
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

test('Production end-to-end verification: clean zero-demo startup, initial admin setup, PDF/DOCX uploads, Ollama qwen3:4b, search/filters, interviews, exports, backup/restore, and persistence', async () => {
  const ctx = await startTestContext();

  // Mock local Ollama server verifying qwen3:4b contract (stream: false, format: 'json', think: false)
  let ollamaOnline = true;
  const capturedPayloads: Record<string, unknown>[] = [];

  const mockOllama = http.createServer((req, res) => {
    if (!ollamaOnline) {
      res.statusCode = 503;
      res.end('Ollama offline');
      return;
    }
    if (req.url === '/api/tags') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ models: [{ name: 'qwen3:4b' }] }));
      return;
    }
    if (req.url === '/api/chat' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        try {
          capturedPayloads.push(
            JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
          );
        } catch {
          // ignore invalid JSON
        }
        res.setHeader('Content-Type', 'application/json');
        const structuredPayload = JSON.stringify({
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
        });
        res.end(
          JSON.stringify({
            message: {
              content: `<think>Verifying factual resume fields only.</think>\n${structuredPayload}`,
            },
          })
        );
      });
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

    // 2. Fresh deployment starts with 0 HR users -> Initial Administrator Setup required
    const setupStatusRes = await fetch(`${ctx.baseUrl}/api/auth/setup-status`);
    assert.equal(setupStatusRes.status, 200);
    const setupStatus = (await setupStatusRes.json()) as { needsInitialSetup: boolean };
    assert.equal(setupStatus.needsInitialSetup, true);

    // Protected endpoints reject unauthenticated requests (401)
    assert.equal((await fetch(`${ctx.baseUrl}/api/candidates`)).status, 401);

    // Complete Initial Administrator Setup
    const setupAdminRes = await fetch(`${ctx.baseUrl}/api/auth/setup-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'INGRAIN Studio Admin',
        email: 'admin.prod@ingrainarchitects.com',
        password: 'StrongProdPassword#2026',
      }),
    });
    assert.equal(setupAdminRes.status, 201);
    const setupAdminData = (await setupAdminRes.json()) as {
      user: { role: string; email: string };
      token: string;
    };
    assert.equal(setupAdminData.user.role, 'admin');
    const adminToken = setupAdminData.token;

    // Second setup attempt must be locked with 403
    const secondSetup = await fetch(`${ctx.baseUrl}/api/auth/setup-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Attacker',
        email: 'attacker@example.com',
        password: 'Password1234',
      }),
    });
    assert.equal(secondSetup.status, 403);

    // 3. Fresh deployment has ZERO demo candidates, ZERO interviews, Dashboard counters all 0
    const dashEmptyRes = await fetch(`${ctx.baseUrl}/api/dashboard/summary`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(dashEmptyRes.status, 200);
    const dashEmpty = (await dashEmptyRes.json()) as {
      counts: Record<string, number>;
      upcomingInterviews: unknown[];
    };
    assert.equal(dashEmpty.counts.totalCandidates, 0);
    assert.equal(dashEmpty.counts.applicationsThisMonth, 0);
    assert.equal(dashEmpty.counts.newToday, 0);
    assert.equal(dashEmpty.counts.shortlisted, 0);
    assert.equal(dashEmpty.counts.interviewsScheduled, 0);
    assert.equal(dashEmpty.counts.hired, 0);
    assert.equal(dashEmpty.upcomingInterviews.length, 0);

    // Verify default AI settings use qwen3:4b and OLLAMA_ENABLED=true
    const initialSettingsRes = await fetch(`${ctx.baseUrl}/api/settings`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const initialSettings = (await initialSettingsRes.json()) as {
      settings: { ollamaModel: string; ollamaEnabled: boolean; ollamaTimeoutMs: number };
    };
    assert.equal(initialSettings.settings.ollamaModel, 'qwen3:4b');
    assert.equal(initialSettings.settings.ollamaEnabled, true);
    assert.equal(initialSettings.settings.ollamaTimeoutMs, 180000);

    // Admin creates an HR User account; verify RBAC (HR User gets 403 on admin routes)
    const createHrRes = await fetch(`${ctx.baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        fullName: 'INGRAIN HR Executive',
        email: 'hr.exec@ingrainarchitects.com',
        password: 'HrExecPassword#2026',
        role: 'hr_user',
      }),
    });
    assert.equal(createHrRes.status, 201);

    const hrToken = await loginAs(ctx.baseUrl, 'hr.exec@ingrainarchitects.com', 'HrExecPassword#2026');
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/users`, { headers: { Authorization: `Bearer ${hrToken}` } }))
        .status,
      403
    );

    // Configure Ollama URL to local mock server with qwen3:4b
    const updateSettingsRes = await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        ollamaEnabled: true,
        ollamaBaseUrl: mockOllamaUrl,
        ollamaModel: 'qwen3:4b',
        ollamaTimeoutMs: 30000,
        autoAiOnUpload: false,
        duplicateWarningEnabled: true,
        backupRetentionDays: 30,
        dataRetentionDays: 365,
      }),
    });
    assert.equal(updateSettingsRes.status, 200);

    // 4. Test Ollama connection & Test Resume Analysis endpoint (verifies qwen3:4b think: false)
    const testOllamaRes = await fetch(`${ctx.baseUrl}/api/settings/ollama/test`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(testOllamaRes.status, 200);
    const ollamaInfo = (await testOllamaRes.json()) as {
      reachable: boolean;
      models: string[];
      lastConnectedAt: string | null;
    };
    assert.equal(ollamaInfo.reachable, true);
    assert.deepEqual(ollamaInfo.models, ['qwen3:4b']);
    assert.ok(ollamaInfo.lastConnectedAt);

    const testAnalysisRes = await fetch(`${ctx.baseUrl}/api/settings/ollama/test-analysis`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(testAnalysisRes.status, 200);
    const testAnalysis = (await testAnalysisRes.json()) as {
      success: boolean;
      model: string;
      interviewQuestionsCount: number;
    };
    assert.equal(testAnalysis.success, true);
    assert.equal(testAnalysis.model, 'qwen3:4b');
    assert.equal(testAnalysis.interviewQuestionsCount, 5);
    const lastChatPayload = capturedPayloads[capturedPayloads.length - 1];
    assert.ok(lastChatPayload);
    assert.equal(lastChatPayload.stream, false);
    assert.equal(lastChatPayload.format, 'json');
    assert.equal(lastChatPayload.think, false);

    // Confirm Test Resume Analysis did NOT save any test candidate to DB
    const stillEmptyRes = await fetch(`${ctx.baseUrl}/api/candidates`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const stillEmpty = (await stillEmptyRes.json()) as { pagination: { total: number } };
    assert.equal(stillEmpty.pagination.total, 0);

    // 5. Public candidate application submission WITHOUT auth (PDF + Portfolio PNG + Portfolio Link)
    const validPdf = buildSimplePdfBuffer([
      'VIKRAM KULKARNI — ARCHITECT',
      'Location: Pune, Maharashtra | Mobile: +91 98220 77889',
      'Experience: 4 Years at Deccan Design Studio working on AutoCAD, Revit BIM, and 22-storey GFC drawings.',
      'Education: B.Arch, Pune University. COA Registered Architect.',
    ]);
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);

    const pubForm = new FormData();
    pubForm.append('fullName', 'Vikram Kulkarni');
    pubForm.append('positionId', '1');
    pubForm.append('city', 'Pune');
    pubForm.append('state', 'Maharashtra');
    pubForm.append('pinCode', '411004');
    pubForm.append('contactNumber', '+91 98220 77889');
    pubForm.append('email', 'vikram.kulkarni@arch.in');
    pubForm.append('totalExperienceYears', '4');
    pubForm.append('totalExperienceMonths', '0');
    pubForm.append('currentMonthlySalaryInr', '60000');
    pubForm.append('expectedMonthlySalaryInr', '78000');
    pubForm.append('noticePeriod', '30 Days');
    pubForm.append('portfolioLink', 'https://behance.net/vikram-kulkarni');
    pubForm.append('additionalNotes', 'Available for studio design test on weekends.');
    pubForm.append('consentGiven', 'true');
    pubForm.append(
      'resume',
      new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }),
      'Vikram_Resume.pdf'
    );
    pubForm.append(
      'portfolios',
      new Blob([new Uint8Array(validPng)], { type: 'image/png' }),
      'Elevation_Sheet.png'
    );

    const pubRes = await fetch(`${ctx.baseUrl}/api/public/apply`, {
      method: 'POST',
      body: pubForm,
    });
    assert.equal(pubRes.status, 201);
    const pubData = (await pubRes.json()) as Record<string, unknown>;
    assert.equal(pubData.candidateId, undefined); // Never leaks internal IDs publicly
    assert.match(String(pubData.candidateCode), /^ING-HR-\d{4}-0001$/);

    // 6. Real DOCX resume upload + extraction via mammoth
    const validDocx = buildMinimalDocxBuffer([
      'ADITI JOSHI — INTERIOR DESIGNER',
      'Location: Mumbai, Maharashtra | 3 Years 6 Months Experience',
      'Skills: AutoCAD, SketchUp, 3ds Max, V-Ray, Joinery Detailing, Material Boards, BOQ Preparation.',
      'Education: B.Des Interior Architecture, Rachana Sansad Mumbai.',
    ]);

    const docxForm = new FormData();
    docxForm.append('fullName', 'Aditi Joshi');
    docxForm.append('positionId', '2'); // Interior Designer
    docxForm.append('city', 'Mumbai');
    docxForm.append('state', 'Maharashtra');
    docxForm.append('pinCode', '400028');
    docxForm.append('contactNumber', '9820554433');
    docxForm.append('email', 'aditi.joshi@interiors.in');
    docxForm.append('totalExperienceYears', '3');
    docxForm.append('totalExperienceMonths', '6');
    docxForm.append('currentMonthlySalaryInr', '52000');
    docxForm.append('expectedMonthlySalaryInr', '68000');
    docxForm.append('noticePeriod', '15 Days');
    docxForm.append('consentGiven', 'true');
    docxForm.append(
      'resume',
      new Blob([new Uint8Array(validDocx)], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
      'Aditi_Resume.docx'
    );

    const docxCreateRes = await fetch(`${ctx.baseUrl}/api/candidates`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
      body: docxForm,
    });
    assert.equal(docxCreateRes.status, 201);
    const docxCreated = (await docxCreateRes.json()) as { candidateId: number; candidateCode: string };
    assert.match(docxCreated.candidateCode, /^ING-HR-\d{4}-0002$/);

    // Verify DOCX text was actually extracted by mammoth
    const docxDocRow = ctx.db
      .prepare(`SELECT extraction_status, extracted_text FROM candidate_documents WHERE candidate_id = ?`)
      .get(docxCreated.candidateId) as { extraction_status: string; extracted_text: string };
    assert.equal(docxDocRow.extraction_status, 'completed');
    assert.ok(docxDocRow.extracted_text.includes('ADITI JOSHI'));
    assert.ok(docxDocRow.extracted_text.includes('SketchUp'));

    // 7. Search, sorting, and multi-criteria filtering
    const listAllRes = await fetch(`${ctx.baseUrl}/api/candidates`, {
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    const listAll = (await listAllRes.json()) as {
      items: { id: number; fullName: string; candidateCode: string }[];
    };
    assert.equal(listAll.items.length, 2);
    const vikramId = listAll.items.find((c) => c.fullName === 'Vikram Kulkarni')!.id;

    const filterLocationRes = await fetch(
      `${ctx.baseUrl}/api/candidates?location=Mumbai&noticePeriod=15+Days&maxSalary=70000`,
      { headers: { Authorization: `Bearer ${hrToken}` } }
    );
    const filterLocation = (await filterLocationRes.json()) as { items: { fullName: string }[] };
    assert.equal(filterLocation.items.length, 1);
    assert.equal(filterLocation.items[0].fullName, 'Aditi Joshi');

    const sortSalaryRes = await fetch(
      `${ctx.baseUrl}/api/candidates?sortBy=expectedSalary&sortDir=desc`,
      { headers: { Authorization: `Bearer ${hrToken}` } }
    );
    const sortSalary = (await sortSalaryRes.json()) as { items: { fullName: string }[] };
    assert.equal(sortSalary.items[0].fullName, 'Vikram Kulkarni');

    // 8. Spoofed non-PDF rejected (400)
    const badForm = new FormData();
    badForm.append('fullName', 'Spoofed File');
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
    assert.equal(
      (
        await fetch(`${ctx.baseUrl}/api/candidates`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${hrToken}` },
          body: badForm,
        })
      ).status,
      400
    );

    // 9. Ollama offline -> Failed -> bring online -> Retry -> Completed
    ollamaOnline = false;
    const failedAiRes = await fetch(
      `${ctx.baseUrl}/api/candidates/${vikramId}/ai/analyze?sync=1`,
      { method: 'POST', headers: { Authorization: `Bearer ${hrToken}` } }
    );
    assert.equal(failedAiRes.status, 202);
    assert.equal(((await failedAiRes.json()) as { analysis: { status: string } }).analysis.status, 'Failed');

    ollamaOnline = true;
    const okAiRes = await fetch(`${ctx.baseUrl}/api/candidates/${vikramId}/ai/analyze?sync=1`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    assert.equal(okAiRes.status, 202);
    const okAi = (await okAiRes.json()) as {
      analysis: {
        status: string;
        modelName: string;
        professionalSummary: string;
        interviewQuestions: string[];
      };
    };
    assert.equal(okAi.analysis.status, 'Completed');
    assert.equal(okAi.analysis.modelName, 'qwen3:4b');
    assert.equal(okAi.analysis.interviewQuestions.length, 5);

    // Verify AI Disabled mode blocks generation cleanly
    await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        ollamaEnabled: false,
        ollamaBaseUrl: mockOllamaUrl,
        ollamaModel: 'qwen3:4b',
        ollamaTimeoutMs: 30000,
        autoAiOnUpload: true,
        duplicateWarningEnabled: true,
        backupRetentionDays: 30,
        dataRetentionDays: 365,
      }),
    });
    const disabledAiAttempt = await fetch(`${ctx.baseUrl}/api/candidates/${vikramId}/ai/analyze`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    assert.equal(disabledAiAttempt.status, 400);

    // Re-enable AI
    await fetch(`${ctx.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        ollamaEnabled: true,
        ollamaBaseUrl: mockOllamaUrl,
        ollamaModel: 'qwen3:4b',
        ollamaTimeoutMs: 30000,
        autoAiOnUpload: false,
        duplicateWarningEnabled: true,
        backupRetentionDays: 30,
        dataRetentionDays: 365,
      }),
    });

    // 10. Scanned / empty-text PDF triggers Manual Review Required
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
    const scanCreated = (await (
      await fetch(`${ctx.baseUrl}/api/candidates`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${hrToken}` },
        body: scanForm,
      })
    ).json()) as { candidateId: number };
    const scanAi = (await (
      await fetch(`${ctx.baseUrl}/api/candidates/${scanCreated.candidateId}/ai/analyze?sync=1`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${hrToken}` },
      })
    ).json()) as { analysis: { status: string } };
    assert.equal(scanAi.analysis.status, 'Manual Review Required');

    // 11. Status updates, HR remarks, interview scheduling & feedback
    assert.equal(
      (
        await fetch(`${ctx.baseUrl}/api/candidates/${vikramId}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hrToken}` },
          body: JSON.stringify({ status: 'Shortlisted', remarks: 'Strong GFC portfolio' }),
        })
      ).status,
      200
    );

    assert.equal(
      (
        await fetch(`${ctx.baseUrl}/api/candidates/${vikramId}/remarks`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hrToken}` },
          body: JSON.stringify({ internalHrRemarks: 'Verified salary slips and COA registration.' }),
        })
      ).status,
      200
    );

    const ivCreate = await fetch(`${ctx.baseUrl}/api/candidates/${vikramId}/interviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hrToken}` },
      body: JSON.stringify({
        interviewType: 'Video Call',
        scheduledAt: new Date(Date.now() + 86400000).toISOString(),
        interviewerName: 'Ar. Siddharth Rao',
        remarks: 'Technical Revit review',
        isFollowup: false,
        updateStatus: true,
      }),
    });
    assert.equal(ivCreate.status, 201);
    const { id: interviewId } = (await ivCreate.json()) as { id: number };

    assert.equal(
      (
        await fetch(`${ctx.baseUrl}/api/interviews/${interviewId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hrToken}` },
          body: JSON.stringify({
            outcome: 'Completed',
            feedback: 'Strong architectural detailing and site coordination knowledge.',
            remarks: 'Technical Revit review',
          }),
        })
      ).status,
      200
    );

    const detail = (await (
      await fetch(`${ctx.baseUrl}/api/candidates/${vikramId}`, {
        headers: { Authorization: `Bearer ${hrToken}` },
      })
    ).json()) as {
      candidate: {
        status: string;
        internalHrRemarks: string;
        portfolioLink: string;
        documents: { id: number; docType: string }[];
        interviews: { outcome: string; feedback: string }[];
      };
    };
    assert.equal(detail.candidate.status, 'Interview Scheduled');
    assert.equal(detail.candidate.portfolioLink, 'https://behance.net/vikram-kulkarni');
    assert.equal(detail.candidate.documents.length, 2); // 1 resume + 1 portfolio
    assert.equal(detail.candidate.interviews[0].outcome, 'Completed');

    // Authenticated document download succeeds; unauthenticated returns 401
    const resumeDocId = detail.candidate.documents.find((d) => d.docType === 'resume')!.id;
    assert.equal((await fetch(`${ctx.baseUrl}/api/documents/${resumeDocId}/download`)).status, 401);
    const authDl = await fetch(`${ctx.baseUrl}/api/documents/${resumeDocId}/download`, {
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    assert.equal(authDl.status, 200);
    assert.equal(Buffer.from(await authDl.arrayBuffer()).subarray(0, 5).toString('ascii'), '%PDF-');

    // 12. Excel (.xlsx) & CSV exports
    const csvRes = await fetch(
      `${ctx.baseUrl}/api/reports/export?type=all_candidates&format=csv`,
      { headers: { Authorization: `Bearer ${hrToken}` } }
    );
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('Vikram Kulkarni'));
    assert.ok(csvText.includes('Aditi Joshi'));

    const xlsxRes = await fetch(
      `${ctx.baseUrl}/api/reports/export?type=salary_expectations&format=xlsx`,
      { headers: { Authorization: `Bearer ${hrToken}` } }
    );
    assert.equal(xlsxRes.status, 200);
    const xlsxBuf = Buffer.from(await xlsxRes.arrayBuffer());
    assert.equal(xlsxBuf[0], 0x50);
    assert.equal(xlsxBuf[1], 0x4b);

    // 13. Administrator Backup AND Restore Verification
    const backupRes = await fetch(`${ctx.baseUrl}/api/backups`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(backupRes.status, 201);
    const backupData = (await backupRes.json()) as {
      backup: { id: string; dbSizeBytes: number; uploadsCount: number; path: string };
    };
    assert.ok(backupData.backup.dbSizeBytes > 0);
    assert.ok(backupData.backup.uploadsCount >= 4);

    // 14. Logout works cleanly
    const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    assert.equal(logoutRes.status, 200);

    // 15. Database Persistence + Backup Restoration across server restart
    const savedTmpDir = ctx.tmpDir;
    const savedDbPath = ctx.dbPath;
    const backupDbFile = path.join(backupData.backup.path, 'iresume.db');
    assert.ok(fs.existsSync(backupDbFile));

    // Close first server instance without removing tmpDir
    await ctx.close(false);

    // Reopen on the same DB -> verify records persisted across restart
    const ctxRestarted = await startTestContext(savedTmpDir);
    try {
      const restartedToken = await loginAs(
        ctxRestarted.baseUrl,
        'admin.prod@ingrainarchitects.com',
        'StrongProdPassword#2026'
      );
      const afterRestart = (await (
        await fetch(`${ctxRestarted.baseUrl}/api/candidates`, {
          headers: { Authorization: `Bearer ${restartedToken}` },
        })
      ).json()) as { pagination: { total: number } };
      assert.equal(afterRestart.pagination.total, 3);

      // Verify BACKUP_CREATED audit log persisted across server restart
      const preRestoreAudit = (await (
        await fetch(`${ctxRestarted.baseUrl}/api/audit-logs`, {
          headers: { Authorization: `Bearer ${restartedToken}` },
        })
      ).json()) as { logs: { action: string }[] };
      assert.ok(preRestoreAudit.logs.some((l) => l.action === 'BACKUP_CREATED'));

      // Mutate DB (archive Vikram) then restore from backup and verify Vikram is active again
      await fetch(`${ctxRestarted.baseUrl}/api/candidates/${vikramId}/archive`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${restartedToken}` },
      });
      const afterArchive = (await (
        await fetch(`${ctxRestarted.baseUrl}/api/candidates`, {
          headers: { Authorization: `Bearer ${restartedToken}` },
        })
      ).json()) as { pagination: { total: number } };
      assert.equal(afterArchive.pagination.total, 2);

      await ctxRestarted.close(false);

      // Restore SQLite backup snapshot
      fs.copyFileSync(backupDbFile, savedDbPath);
      for (const walSuffix of ['-wal', '-shm']) {
        if (fs.existsSync(savedDbPath + walSuffix)) {
          fs.unlinkSync(savedDbPath + walSuffix);
        }
      }

      const ctxRestored = await startTestContext(savedTmpDir);
      try {
        const restoredToken = await loginAs(
          ctxRestored.baseUrl,
          'admin.prod@ingrainarchitects.com',
          'StrongProdPassword#2026'
        );
        const afterRestore = (await (
          await fetch(`${ctxRestored.baseUrl}/api/candidates`, {
            headers: { Authorization: `Bearer ${restoredToken}` },
          })
        ).json()) as { pagination: { total: number } };
        assert.equal(afterRestore.pagination.total, 3);

        // Verify pre-backup audit logs are intact in the restored snapshot
        const auditRes = await fetch(`${ctxRestored.baseUrl}/api/audit-logs`, {
          headers: { Authorization: `Bearer ${restoredToken}` },
        });
        const auditData = (await auditRes.json()) as { logs: { action: string }[] };
        const actions = new Set(auditData.logs.map((l) => l.action));
        assert.ok(actions.has('INITIAL_ADMIN_SETUP'));
        assert.ok(actions.has('CANDIDATE_CREATED'));
        assert.ok(actions.has('STATUS_CHANGED'));
        assert.ok(actions.has('INTERVIEW_SCHEDULED'));
        assert.ok(actions.has('OLLAMA_TEST_ANALYSIS'));
        assert.ok(actions.has('REPORT_EXPORTED'));
      } finally {
        await ctxRestored.close(true);
      }
    } catch (err) {
      fs.rmSync(savedTmpDir, { recursive: true, force: true });
      throw err;
    }
  } finally {
    await ctx.close(true);
    mockOllama.closeAllConnections?.();
    await new Promise<void>((resolve) => mockOllama.close(() => resolve()));
  }
});

test('Administrator-only Legacy Demo Cleanup Migration backs up DB, removes ONLY legacy demo records, and preserves genuine candidates', async () => {
  const ctx = await startTestContext();
  try {
    const setupRes = await fetch(`${ctx.baseUrl}/api/auth/setup-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Migration Admin',
        email: 'migration.admin@ingrainarchitects.com',
        password: 'MigrationPassword#2026',
      }),
    });
    const { token: adminToken } = (await setupRes.json()) as { token: string };

    const validPdf = buildSimplePdfBuffer(['RESUME CONTENT', 'Architect 5 years experience']);

    // Insert 1 legacy pilot demo candidate matching pilot signature
    const legacyForm = new FormData();
    legacyForm.append('fullName', 'Ananya Deshpande');
    legacyForm.append('positionId', '2');
    legacyForm.append('city', 'Mumbai');
    legacyForm.append('state', 'Maharashtra');
    legacyForm.append('contactNumber', '9820411820');
    legacyForm.append('email', 'ananya.deshpande@archmail.in');
    legacyForm.append('noticePeriod', '30 Days');
    legacyForm.append('consentGiven', 'true');
    legacyForm.append('resume', new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }), 'demo.pdf');
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/public/apply`, { method: 'POST', body: legacyForm })).status,
      201
    );

    // Insert 1 genuine production candidate
    const genuineForm = new FormData();
    genuineForm.append('fullName', 'Nikhil Gokhale');
    genuineForm.append('positionId', '2');
    genuineForm.append('city', 'Pune');
    genuineForm.append('state', 'Maharashtra');
    genuineForm.append('contactNumber', '9850123456');
    genuineForm.append('email', 'nikhil.gokhale@studio.in');
    genuineForm.append('noticePeriod', '30 Days');
    genuineForm.append('consentGiven', 'true');
    genuineForm.append(
      'resume',
      new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }),
      'genuine.pdf'
    );
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/public/apply`, { method: 'POST', body: genuineForm })).status,
      201
    );

    // 1. Preview identifies 1 legacy demo candidate and 1 genuine candidate preserved
    const previewRes = await fetch(`${ctx.baseUrl}/api/admin/demo-cleanup/preview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(previewRes.status, 200);
    const { preview } = (await previewRes.json()) as {
      preview: { candidateCount: number; genuineCandidatesPreserved: number };
    };
    assert.equal(preview.candidateCount, 1);
    assert.equal(preview.genuineCandidatesPreserved, 1);

    // 2. Execute without exact confirmation phrase is rejected (400)
    const badConfirm = await fetch(`${ctx.baseUrl}/api/admin/demo-cleanup/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ confirmation: 'wrong phrase' }),
    });
    assert.equal(badConfirm.status, 400);

    // 3. Execute with exact confirmation creates backup first, deletes ONLY demo record, preserves genuine candidate
    const execRes = await fetch(`${ctx.baseUrl}/api/admin/demo-cleanup/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ confirmation: 'CONFIRM DEMO CLEANUP' }),
    });
    assert.equal(execRes.status, 200);
    const execData = (await execRes.json()) as {
      backup: { id: string; path: string };
      result: { deletedCandidates: number; deletedFiles: number; preservedCandidates: number };
    };
    assert.ok(fs.existsSync(path.join(execData.backup.path, 'iresume.db')));
    assert.equal(execData.result.deletedCandidates, 1);
    assert.equal(execData.result.deletedFiles, 1);
    assert.equal(execData.result.preservedCandidates, 1);

    const remaining = (await (
      await fetch(`${ctx.baseUrl}/api/candidates`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()) as { items: { fullName: string }[] };
    assert.equal(remaining.items.length, 1);
    assert.equal(remaining.items[0].fullName, 'Nikhil Gokhale');
  } finally {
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

    assert.equal(
      (await fetch(`${baseUrl}/api/public/apply`, { method: 'POST', body: makeForm(true) })).status,
      400
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/public/apply`, { method: 'POST', body: makeForm(false) })).status,
      201
    );
    assert.equal(
      (await fetch(`${baseUrl}/api/public/apply`, { method: 'POST', body: makeForm(false) })).status,
      429
    );

    const badLogin = () =>
      fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'nobody@ingrainarchitects.com', password: 'wrong' }),
      });
    assert.equal((await badLogin()).status, 401);
    assert.equal((await badLogin()).status, 401);
    assert.equal((await badLogin()).status, 429);
  } finally {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

const EXPECTED_16_POSITIONS = [
  'Junior Architect',
  'Interior Designer',
  'Purchase Manager',
  '3D Visualiser',
  'Draftsman',
  'Business Development Associate (Real Estate)',
  'Senior Interior Designer',
  'Associate Architect',
  'Architect (Freshers)',
  'Internship',
  'Project Manager (Construction)',
  'Civil Draughtsman',
  'Driver',
  'Office Assistant',
  'Telecaller',
  'Architect - Mid Level',
];

test('Job Positions: exact 16 default positions in exact order, HR CRUD sync, duplicate prevention, and legacy DB migration preserving historical applications', async () => {
  const ctx = await startTestContext();
  try {
    // 1. Fresh DB exposes all 16 positions active in exact order on public application form
    const pubPosRes = await fetch(`${ctx.baseUrl}/api/public/positions`);
    assert.equal(pubPosRes.status, 200);
    const pubPosData = (await pubPosRes.json()) as {
      positions: { id: number; title: string }[];
    };
    assert.deepEqual(
      pubPosData.positions.map((p) => p.title),
      EXPECTED_16_POSITIONS
    );

    // Setup initial admin
    const setupRes = await fetch(`${ctx.baseUrl}/api/auth/setup-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Positions Admin',
        email: 'positions.admin@ingrainarchitects.com',
        password: 'PositionsAdmin#2026',
      }),
    });
    assert.equal(setupRes.status, 201);
    const { token: adminToken } = (await setupRes.json()) as { token: string };

    // 2. HR Dashboard Job Positions endpoint matches exact order & all 16 active by default
    const hrPosRes = await fetch(`${ctx.baseUrl}/api/positions`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(hrPosRes.status, 200);
    const hrPosData = (await hrPosRes.json()) as {
      positions: { id: number; title: string; isActive: boolean }[];
    };
    assert.deepEqual(
      hrPosData.positions.map((p) => p.title),
      EXPECTED_16_POSITIONS
    );
    assert.ok(hrPosData.positions.every((p) => p.isActive));

    // 3. Duplicate prevention (exact, case-insensitive, extra spaces)
    for (const dupTitle of ['Junior Architect', 'junior architect', '  Architect  -  Mid  Level ']) {
      const dupRes = await fetch(`${ctx.baseUrl}/api/positions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ title: dupTitle, department: 'Architecture' }),
      });
      assert.equal(dupRes.status, 409);
    }

    // 4. Add a new position -> automatically appears on public form after the 16 positions
    const createRes = await fetch(`${ctx.baseUrl}/api/positions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'BIM Coordinator',
        department: 'Architecture',
        minExperienceYears: 3,
        maxExperienceYears: 7,
        description: 'Coordinate studio Revit BIM models.',
        mandatorySkills: ['Revit', 'Navisworks'],
        preferredSkills: ['Dynamo'],
      }),
    });
    assert.equal(createRes.status, 201);
    const createdPos = ((await createRes.json()) as { position: { id: number; title: string } }).position;

    const pubAfterAdd = (await (await fetch(`${ctx.baseUrl}/api/public/positions`)).json()) as {
      positions: { id: number; title: string }[];
    };
    assert.deepEqual(
      pubAfterAdd.positions.map((p) => p.title),
      [...EXPECTED_16_POSITIONS, 'BIM Coordinator']
    );

    // 5. Edit position title & verify duplicate rejection on edit
    const dupEditRes = await fetch(`${ctx.baseUrl}/api/positions/${createdPos.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ title: '  3d visualiser ', department: 'Architecture', isActive: true }),
    });
    assert.equal(dupEditRes.status, 409);

    const editRes = await fetch(`${ctx.baseUrl}/api/positions/${createdPos.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        title: 'Senior BIM Coordinator',
        department: 'Architecture',
        minExperienceYears: 4,
        maxExperienceYears: 8,
        description: 'Lead BIM coordination.',
        mandatorySkills: ['Revit'],
        preferredSkills: ['Dynamo'],
        isActive: true,
      }),
    });
    assert.equal(editRes.status, 200);

    // 6. Deactivate position -> disappears from public form & rejected on public apply; reactivate -> returns
    const deactRes = await fetch(`${ctx.baseUrl}/api/positions/${createdPos.id}/toggle`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(deactRes.status, 200);
    assert.equal(((await deactRes.json()) as { isActive: boolean }).isActive, false);

    const pubAfterDeact = (await (await fetch(`${ctx.baseUrl}/api/public/positions`)).json()) as {
      positions: { id: number; title: string }[];
    };
    assert.equal(pubAfterDeact.positions.length, 16);
    assert.ok(!pubAfterDeact.positions.some((p) => p.id === createdPos.id));

    const validPdf = buildSimplePdfBuffer(['APPLICANT RESUME', 'BIM Specialist 5 years']);
    const inactiveApplyForm = new FormData();
    inactiveApplyForm.append('fullName', 'Test Inactive Role');
    inactiveApplyForm.append('positionId', String(createdPos.id));
    inactiveApplyForm.append('city', 'Mumbai');
    inactiveApplyForm.append('state', 'Maharashtra');
    inactiveApplyForm.append('contactNumber', '9820112233');
    inactiveApplyForm.append('noticePeriod', '30 Days');
    inactiveApplyForm.append('consentGiven', 'true');
    inactiveApplyForm.append(
      'resume',
      new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }),
      'resume.pdf'
    );
    assert.equal(
      (await fetch(`${ctx.baseUrl}/api/public/apply`, { method: 'POST', body: inactiveApplyForm })).status,
      400
    );

    // Reactivate -> appears again on public form
    const reactRes = await fetch(`${ctx.baseUrl}/api/positions/${createdPos.id}/toggle`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(reactRes.status, 200);
    assert.equal(((await reactRes.json()) as { isActive: boolean }).isActive, true);

    // 7. Submit candidate for #16 'Architect - Mid Level' and verify saved position in candidate DB
    const midLevelPos = pubPosData.positions[15];
    assert.equal(midLevelPos.title, 'Architect - Mid Level');
    const applyForm = new FormData();
    applyForm.append('fullName', 'Kunal Deshpande');
    applyForm.append('positionId', String(midLevelPos.id));
    applyForm.append('city', 'Pune');
    applyForm.append('state', 'Maharashtra');
    applyForm.append('contactNumber', '9820776655');
    applyForm.append('noticePeriod', '30 Days');
    applyForm.append('consentGiven', 'true');
    applyForm.append(
      'resume',
      new Blob([new Uint8Array(validPdf)], { type: 'application/pdf' }),
      'kunal.pdf'
    );
    const applyRes = await fetch(`${ctx.baseUrl}/api/public/apply`, { method: 'POST', body: applyForm });
    assert.equal(applyRes.status, 201);

    const candList = (await (
      await fetch(`${ctx.baseUrl}/api/candidates`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()) as { items: { fullName: string; positionId: number; positionTitle: string }[] };
    assert.equal(candList.items[0].fullName, 'Kunal Deshpande');
    assert.equal(candList.items[0].positionId, midLevelPos.id);
    assert.equal(candList.items[0].positionTitle, 'Architect - Mid Level');
  } finally {
    await ctx.close();
  }

  // 8. Legacy pre-v2 database upgrade preserves existing candidate applications & historical position names
  const legacyTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingrain-legacy-pos-'));
  const legacyDbPath = path.join(legacyTmpDir, 'data', 'test.db');
  fs.mkdirSync(path.dirname(legacyDbPath), { recursive: true });
  const now = new Date().toISOString();

  // Create a pre-v2 schema database with old positions + a candidate applied to legacy 'Senior Architect'
  const rawDb = new Database(legacyDbPath);
  rawDb.exec(`
    CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
    INSERT INTO schema_migrations (version, applied_at) VALUES (1, '${now}');
    CREATE TABLE hr_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, full_name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL, role TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE job_positions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL UNIQUE COLLATE NOCASE,
      department TEXT NOT NULL DEFAULT 'Architecture', min_experience_years REAL NOT NULL DEFAULT 0,
      max_experience_years REAL, description TEXT NOT NULL DEFAULT '',
      mandatory_skills TEXT NOT NULL DEFAULT '[]', preferred_skills TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE candidates (
      id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_code TEXT NOT NULL UNIQUE, full_name TEXT NOT NULL,
      normalized_mobile TEXT, contact_number TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
      city TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', pin_code TEXT NOT NULL DEFAULT '',
      total_experience_years INTEGER NOT NULL DEFAULT 0, total_experience_months INTEGER NOT NULL DEFAULT 0,
      current_monthly_salary_inr INTEGER, expected_monthly_salary_inr INTEGER,
      notice_period TEXT NOT NULL DEFAULT '30 Days', custom_notice_period TEXT,
      portfolio_link TEXT NOT NULL DEFAULT '', additional_notes TEXT NOT NULL DEFAULT '',
      consent_given INTEGER NOT NULL DEFAULT 0, consent_timestamp TEXT, source TEXT NOT NULL DEFAULT 'hr_entry',
      is_draft INTEGER NOT NULL DEFAULT 0, is_archived INTEGER NOT NULL DEFAULT 0,
      created_by_user_id INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL, position_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'New', internal_hr_remarks TEXT NOT NULL DEFAULT '',
      submitted_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE candidate_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL, doc_type TEXT NOT NULL,
      original_filename TEXT NOT NULL, stored_filename TEXT NOT NULL UNIQUE, mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL, sha256_hash TEXT NOT NULL, extracted_text TEXT NOT NULL DEFAULT '',
      extraction_status TEXT NOT NULL DEFAULT 'pending', uploaded_by_user_id INTEGER, uploaded_at TEXT NOT NULL
    );
    CREATE TABLE resume_ai_analyses (
      id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL, application_id INTEGER NOT NULL,
      document_id INTEGER, status TEXT NOT NULL DEFAULT 'Pending', model_name TEXT, ollama_base_url TEXT,
      professional_summary TEXT, extracted_json TEXT, job_relevant_experience TEXT, key_strengths_json TEXT,
      verification_items_json TEXT, interview_questions_json TEXT, form_comparison_json TEXT,
      raw_response TEXT, error_message TEXT, started_at TEXT, completed_at TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE interviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL, application_id INTEGER NOT NULL,
      interview_type TEXT NOT NULL, scheduled_at TEXT NOT NULL, interviewer_name TEXT NOT NULL,
      remarks TEXT NOT NULL DEFAULT '', outcome TEXT NOT NULL DEFAULT 'Scheduled',
      feedback TEXT NOT NULL DEFAULT '', is_followup INTEGER NOT NULL DEFAULT 0,
      created_by_user_id INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE candidate_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT, candidate_id INTEGER NOT NULL, application_id INTEGER NOT NULL,
      old_status TEXT, new_status TEXT NOT NULL, remarks TEXT NOT NULL DEFAULT '',
      changed_by_user_id INTEGER, changed_by_name TEXT NOT NULL DEFAULT 'System', changed_at TEXT NOT NULL
    );
    CREATE TABLE audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, user_name TEXT NOT NULL DEFAULT 'System',
      user_role TEXT NOT NULL DEFAULT 'system', action TEXT NOT NULL, entity_type TEXT NOT NULL,
      entity_id TEXT, details_json TEXT NOT NULL DEFAULT '{}', ip_address TEXT, created_at TEXT NOT NULL
    );
    CREATE TABLE system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
  `);
  rawDb
    .prepare(
      `INSERT INTO job_positions (id, title, department, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`
    )
    .run(1, 'Junior Architect', 'Architecture', now, now);
  rawDb
    .prepare(
      `INSERT INTO job_positions (id, title, department, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`
    )
    .run(2, 'Senior Architect', 'Architecture', now, now);
  rawDb
    .prepare(
      `INSERT INTO candidates (id, candidate_code, full_name, normalized_mobile, contact_number, city, state, created_at, updated_at)
       VALUES (1, 'ING-HR-2026-0001', 'Historical Applicant', '9820001111', '9820001111', 'Mumbai', 'Maharashtra', ?, ?)`
    )
    .run(now, now);
  rawDb
    .prepare(
      `INSERT INTO applications (id, candidate_id, position_id, status, submitted_at, updated_at)
       VALUES (1, 1, 2, 'Shortlisted', ?, ?)`
    )
    .run(now, now);
  rawDb.close();

  const upgradedCtx = await startTestContext(legacyTmpDir);
  try {
    // Public form shows the exact 16 active positions in exact order 1..16
    const upgradedPub = (await (await fetch(`${upgradedCtx.baseUrl}/api/public/positions`)).json()) as {
      positions: { id: number; title: string }[];
    };
    assert.deepEqual(
      upgradedPub.positions.map((p) => p.title),
      EXPECTED_16_POSITIONS
    );

    // Existing historical candidate and historical position name 'Senior Architect' are 100% preserved
    const histRow = upgradedCtx.db
      .prepare(
        `SELECT c.full_name, p.title AS position_title, p.is_active
         FROM candidates c
         JOIN applications a ON a.candidate_id = c.id
         JOIN job_positions p ON p.id = a.position_id
         WHERE c.id = 1`
      )
      .get() as { full_name: string; position_title: string; is_active: number };
    assert.equal(histRow.full_name, 'Historical Applicant');
    assert.equal(histRow.position_title, 'Senior Architect');
    assert.equal(histRow.is_active, 0);
  } finally {
    await upgradedCtx.close(true);
  }
});
