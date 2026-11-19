import type {
  AuditLogRecord,
  CandidateDetail,
  CandidateListItem,
  DashboardSummary,
  DemoCleanupPreview,
  DuplicateMatch,
  HrUser,
  InterviewRecord,
  JobPosition,
  OllamaTestAnalysisResult,
  ReportType,
  ResumeAiAnalysis,
  SystemSettings,
} from '../shared/types';

export class ApiError extends Error {
  status: number;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const TOKEN_STORAGE_KEY = 'ingrain_iresume_auth_token';

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(fn: (() => void) | null) {
  unauthorizedHandler = fn;
}

export function getAuthToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null) {
  try {
    if (token) {
      window.sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

function buildAuthHeaders(extra?: HeadersInit, includeJsonContentType = false): HeadersInit {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (extra) {
    if (extra instanceof Headers) {
      extra.forEach((v, k) => {
        headers[k] = v;
      });
    } else if (Array.isArray(extra)) {
      extra.forEach(([k, v]) => {
        headers[k] = v;
      });
    } else {
      Object.assign(headers, extra);
    }
  }
  return headers;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const isFormData = init?.body instanceof FormData;
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: buildAuthHeaders(init?.headers, !isFormData),
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    if (res.status === 401 && url !== '/api/auth/login') {
      setAuthToken(null);
      unauthorizedHandler?.();
    }
    throw new ApiError(
      String(data.error || `Request failed (${res.status})`),
      res.status,
      data
    );
  }

  return data as T;
}

function toQueryString(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      sp.set(k, String(v));
    }
  }
  const str = sp.toString();
  return str ? `?${str}` : '';
}

export const api = {
  // Authenticated binary download & preview helpers (work reliably inside cross-site iframes)
  downloadFile: async (url: string, fallbackFilename: string) => {
    const res = await fetch(url, {
      credentials: 'include',
      headers: buildAuthHeaders(),
    });
    if (!res.ok) {
      if (res.status === 401) {
        setAuthToken(null);
        unauthorizedHandler?.();
      }
      throw new ApiError(`Download failed (${res.status})`, res.status);
    }
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = disposition.match(/filename="([^"]+)"/i);
    const filename = match ? match[1] : fallbackFilename;
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
  },

  fetchBlobUrl: async (url: string): Promise<string> => {
    const res = await fetch(url, {
      credentials: 'include',
      headers: buildAuthHeaders(),
    });
    if (!res.ok) {
      if (res.status === 401) {
        setAuthToken(null);
        unauthorizedHandler?.();
      }
      throw new ApiError(`Unable to load document preview (${res.status})`, res.status);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  // Auth & Initial Setup
  getSetupStatus: () => request<{ needsInitialSetup: boolean }>('/api/auth/setup-status'),
  setupInitialAdmin: async (payload: { fullName: string; email: string; password: string }) => {
    const data = await request<{ user: HrUser; token: string }>('/api/auth/setup-admin', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data.token) {
      setAuthToken(data.token);
    }
    return data;
  },
  me: () => request<{ user: HrUser | null }>('/api/auth/session'),
  login: async (email: string, password: string) => {
    const data = await request<{ user: HrUser; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    if (data.token) {
      setAuthToken(data.token);
    }
    return data;
  },
  logout: async () => {
    try {
      return await request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
    } finally {
      setAuthToken(null);
    }
  },
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  // Public self-submission
  getPublicPositions: () =>
    request<{ positions: Pick<JobPosition, 'id' | 'title' | 'department' | 'minExperienceYears' | 'maxExperienceYears' | 'description'>[] }>(
      '/api/public/positions'
    ),
  submitPublicApplication: (formData: FormData) =>
    request<{ message: string; candidateCode: string; submittedAt: string }>('/api/public/apply', {
      method: 'POST',
      body: formData,
    }),

  // Dashboard
  getDashboardSummary: () => request<DashboardSummary>('/api/dashboard/summary'),

  // Positions
  getPositions: () => request<{ positions: JobPosition[] }>('/api/positions'),
  createPosition: (payload: Partial<JobPosition>) =>
    request<{ position: JobPosition }>('/api/positions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePosition: (id: number, payload: Partial<JobPosition>) =>
    request<{ ok: boolean }>(`/api/positions/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  togglePosition: (id: number) =>
    request<{ isActive: boolean }>(`/api/positions/${id}/toggle`, { method: 'PATCH' }),

  // Candidates
  checkDuplicate: (payload: {
    fullName?: string;
    contactNumber?: string;
    email?: string;
    city?: string;
  }) =>
    request<{ duplicates: DuplicateMatch[] }>('/api/candidates/check-duplicate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getCandidates: (filters: Record<string, string | number | boolean | undefined | null>) =>
    request<{
      items: CandidateListItem[];
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
    }>(`/api/candidates${toQueryString(filters)}`),

  createCandidate: (formData: FormData) =>
    request<{
      message: string;
      candidateCode: string;
      candidateId: number;
      applicationId: number;
      analysisId: number | null;
      submittedAt: string;
      duplicates: DuplicateMatch[];
    }>('/api/candidates', {
      method: 'POST',
      body: formData,
    }),

  getCandidate: (id: number) => request<{ candidate: CandidateDetail }>(`/api/candidates/${id}`),

  updateCandidate: (id: number, payload: Record<string, unknown>) =>
    request<{ ok: boolean }>(`/api/candidates/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  updateCandidateStatus: (id: number, status: string, remarks: string) =>
    request<{ ok: boolean; previousStatus: string; newStatus: string }>(
      `/api/candidates/${id}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status, remarks }),
      }
    ),

  updateCandidateRemarks: (id: number, internalHrRemarks: string) =>
    request<{ ok: boolean }>(`/api/candidates/${id}/remarks`, {
      method: 'PATCH',
      body: JSON.stringify({ internalHrRemarks }),
    }),

  archiveCandidate: (id: number) =>
    request<{ ok: boolean }>(`/api/candidates/${id}/archive`, { method: 'PATCH' }),

  uploadDocument: (candidateId: number, file: File, docType: 'resume' | 'portfolio') => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('docType', docType);
    return request<{ documentId: number; extractionStatus: string; analysisId: number | null }>(
      `/api/candidates/${candidateId}/documents`,
      { method: 'POST', body: fd }
    );
  },

  documentUrl: (docId: number, inline = false) =>
    `/api/documents/${docId}/download${inline ? '?inline=1' : ''}`,

  // AI
  triggerAiAnalysis: (candidateId: number) =>
    request<{ analysis: ResumeAiAnalysis }>(`/api/candidates/${candidateId}/ai/analyze`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  getAiAnalyses: (status?: string) =>
    request<{
      counts: Record<string, number>;
      items: (ResumeAiAnalysis & {
        candidateCode: string;
        candidateName: string;
        positionTitle: string;
        recruitmentStatus: string;
        location: string;
      })[];
    }>(`/api/ai/analyses${toQueryString({ status })}`),

  retryFailedAi: () => request<{ queuedCount: number }>('/api/ai/retry-failed', { method: 'POST' }),

  // Interviews
  getInterviews: () => request<{ interviews: InterviewRecord[] }>('/api/interviews'),
  scheduleInterview: (
    candidateId: number,
    payload: {
      interviewType: string;
      scheduledAt: string;
      interviewerName: string;
      remarks: string;
      isFollowup: boolean;
      updateStatus: boolean;
    }
  ) =>
    request<{ id: number }>(`/api/candidates/${candidateId}/interviews`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateInterview: (
    interviewId: number,
    payload: { outcome: string; feedback: string; remarks: string; scheduledAt?: string }
  ) =>
    request<{ ok: boolean }>(`/api/interviews/${interviewId}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Reports
  getReportPreview: (
    type: ReportType,
    filters: Record<string, string | number | undefined | null>
  ) =>
    request<{
      report: {
        title: string;
        columns: { key: string; header: string }[];
        rows: Record<string, string | number>[];
      };
      totalRows: number;
    }>(`/api/reports/preview${toQueryString({ type, ...filters })}`),

  reportExportUrl: (
    type: ReportType,
    format: 'xlsx' | 'csv',
    filters: Record<string, string | number | undefined | null>
  ) => `/api/reports/export${toQueryString({ type, format, ...filters })}`,

  // Settings & Admin
  getSettings: () => request<{ settings: SystemSettings }>('/api/settings'),
  updateSettings: (settings: SystemSettings) =>
    request<{ ok: boolean }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),
  testOllama: (ollamaBaseUrl?: string) =>
    request<{
      reachable: boolean;
      baseUrl: string;
      models: string[];
      lastConnectedAt?: string | null;
      error?: string;
    }>('/api/settings/ollama/test', {
      method: 'POST',
      body: JSON.stringify({ ollamaBaseUrl }),
    }),
  testOllamaAnalysis: (payload?: { ollamaBaseUrl?: string; ollamaModel?: string }) =>
    request<OllamaTestAnalysisResult & { lastConnectedAt?: string | null }>(
      '/api/settings/ollama/test-analysis',
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      }
    ),
  getUsers: () => request<{ users: HrUser[] }>('/api/users'),
  createUser: (payload: { fullName: string; email: string; password: string; role: 'admin' | 'hr_user' }) =>
    request<{ user: HrUser }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  toggleUser: (id: number) =>
    request<{ isActive: boolean }>(`/api/users/${id}/toggle`, { method: 'PATCH' }),
  getBackups: () =>
    request<{
      backups: { id: string; createdAt: string; dbSizeBytes: number; uploadsCount: number; path: string }[];
    }>('/api/backups'),
  createBackup: () =>
    request<{
      backup: { id: string; createdAt: string; dbSizeBytes: number; uploadsCount: number; path: string };
    }>('/api/backups', { method: 'POST' }),
  previewDemoCleanup: () =>
    request<{ preview: DemoCleanupPreview }>('/api/admin/demo-cleanup/preview'),
  executeDemoCleanup: (confirmation: string) =>
    request<{
      backup: { id: string; createdAt: string; dbSizeBytes: number; uploadsCount: number; path: string };
      result: { deletedCandidates: number; deletedFiles: number; preservedCandidates: number };
    }>('/api/admin/demo-cleanup/execute', {
      method: 'POST',
      body: JSON.stringify({ confirmation }),
    }),
  purgeExpiredArchived: (confirmation: string) =>
    request<{
      backup: { id: string; createdAt: string; dbSizeBytes: number; uploadsCount: number; path: string };
      purgedCandidates: number;
      purgedFiles: number;
      retentionDays: number;
    }>('/api/admin/retention/purge', {
      method: 'POST',
      body: JSON.stringify({ confirmation }),
    }),
  getAuditLogs: (search?: string) =>
    request<{ logs: AuditLogRecord[] }>(`/api/audit-logs${toQueryString({ search })}`),
};
