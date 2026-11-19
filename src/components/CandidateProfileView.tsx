import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  APPLICATION_STATUSES,
  INTERVIEW_OUTCOMES,
  INTERVIEW_TYPES,
  NOTICE_PERIOD_OPTIONS,
  type CandidateDetail,
  type HrUser,
  type InterviewRecord,
  type JobPosition,
} from '../shared/types';
import {
  displayNoticePeriod,
  formatExperience,
  formatFileSize,
  formatIndianMobile,
  formatInr,
} from '../shared/validation';
import { statusTextColor } from './DashboardView';

interface CandidateProfileViewProps {
  candidateId: number;
  currentUser: HrUser;
  onBack: () => void;
}

export function CandidateProfileView({
  candidateId,
  currentUser,
  onBack,
}: CandidateProfileViewProps) {
  const [candidate, setCandidate] = useState<CandidateDetail | null>(null);
  const [positions, setPositions] = useState<JobPosition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Status update controls
  const [selectedStatus, setSelectedStatus] = useState('');
  const [statusRemark, setStatusRemark] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  // Internal HR remarks
  const [hrRemarks, setHrRemarks] = useState('');
  const [savingRemarks, setSavingRemarks] = useState(false);

  // AI controls
  const [aiTab, setAiTab] = useState<'summary' | 'extracted' | 'questions' | 'compare'>('summary');
  const [triggeringAi, setTriggeringAi] = useState(false);
  const [copiedAi, setCopiedAi] = useState(false);

  // Interview form
  const [showInterviewForm, setShowInterviewForm] = useState(false);
  const [ivType, setIvType] = useState<'Telephonic' | 'Video Call' | 'Physical'>('Video Call');
  const [ivDateTime, setIvDateTime] = useState('');
  const [ivInterviewer, setIvInterviewer] = useState('');
  const [ivRemarks, setIvRemarks] = useState('');
  const [ivFollowup, setIvFollowup] = useState(false);
  const [ivUpdateStatus, setIvUpdateStatus] = useState(true);
  const [savingInterview, setSavingInterview] = useState(false);

  // Editing interview feedback
  const [editingIvId, setEditingIvId] = useState<number | null>(null);
  const [ivFeedbackDraft, setIvFeedbackDraft] = useState('');
  const [ivOutcomeDraft, setIvOutcomeDraft] = useState<string>('Completed');

  // Edit candidate details modal
  const [editingDetails, setEditingDetails] = useState(false);
  const [editForm, setEditForm] = useState<Record<string, string>>({});

  // Document preview modal (authenticated Blob URL so cross-site iframes work without cookies)
  const [previewDoc, setPreviewDoc] = useState<{
    id: number;
    name: string;
    mime: string;
    blobUrl: string;
  } | null>(null);
  const [loadingDocId, setLoadingDocId] = useState<number | null>(null);
  const previewBlobUrlRef = useRef<string | null>(null);

  const closePreviewDoc = useCallback(() => {
    setPreviewDoc((prev) => {
      if (prev?.blobUrl) {
        URL.revokeObjectURL(prev.blobUrl);
      }
      previewBlobUrlRef.current = null;
      return null;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current);
        previewBlobUrlRef.current = null;
      }
    };
  }, []);

  const openPreviewDoc = async (doc: { id: number; originalFilename: string; mimeType: string }) => {
    setLoadingDocId(doc.id);
    setError(null);
    try {
      const blobUrl = await api.fetchBlobUrl(api.documentUrl(doc.id, true));
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current);
      }
      previewBlobUrlRef.current = blobUrl;
      setPreviewDoc({
        id: doc.id,
        name: doc.originalFilename,
        mime: doc.mimeType,
        blobUrl,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview document.');
    } finally {
      setLoadingDocId(null);
    }
  };

  const downloadDoc = async (id: number, originalFilename: string) => {
    setLoadingDocId(id);
    setError(null);
    try {
      await api.downloadFile(api.documentUrl(id, false), originalFilename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download document.');
    } finally {
      setLoadingDocId(null);
    }
  };

  const resumeReplaceRef = useRef<HTMLInputElement>(null);
  const portfolioUploadRef = useRef<HTMLInputElement>(null);

  const loadCandidate = useCallback(async () => {
    try {
      const res = await api.getCandidate(candidateId);
      setCandidate(res.candidate);
      setSelectedStatus(res.candidate.status);
      setHrRemarks(res.candidate.internalHrRemarks || '');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load candidate profile.');
    } finally {
      setLoading(false);
    }
  }, [candidateId]);

  useEffect(() => {
    setLoading(true);
    void loadCandidate();
    api
      .getPositions()
      .then((res) => setPositions(res.positions))
      .catch(() => {});
  }, [loadCandidate]);

  // Poll automatically while AI status is Pending or Processing
  useEffect(() => {
    const status = candidate?.latestAnalysis?.status;
    if (status !== 'Pending' && status !== 'Processing') return;
    const timer = setInterval(() => {
      void loadCandidate();
    }, 2500);
    return () => clearInterval(timer);
  }, [candidate?.latestAnalysis?.status, loadCandidate]);

  const showToast = (msg: string) => {
    setBanner(msg);
    setTimeout(() => setBanner(null), 4500);
  };

  const handleStatusSave = async () => {
    if (!candidate || !selectedStatus) return;
    setSavingStatus(true);
    try {
      await api.updateCandidateStatus(candidate.id, selectedStatus, statusRemark);
      setStatusRemark('');
      await loadCandidate();
      showToast(`Candidate status updated to ${selectedStatus}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update status.');
    } finally {
      setSavingStatus(false);
    }
  };

  const handleSaveRemarks = async () => {
    if (!candidate) return;
    setSavingRemarks(true);
    try {
      await api.updateCandidateRemarks(candidate.id, hrRemarks);
      await loadCandidate();
      showToast('Internal HR remarks saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save remarks.');
    } finally {
      setSavingRemarks(false);
    }
  };

  const handleTriggerAi = async () => {
    if (!candidate) return;
    setTriggeringAi(true);
    setError(null);
    try {
      await api.triggerAiAnalysis(candidate.id);
      await loadCandidate();
      showToast('Local Ollama resume analysis queued.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to trigger Ollama analysis.');
    } finally {
      setTriggeringAi(false);
    }
  };

  const handleCopyAiSummary = async () => {
    const ai = candidate?.latestAnalysis;
    if (!ai) return;
    const lines = [
      `INGRAIN iResume AI Summary — ${candidate.fullName} (${candidate.candidateCode})`,
      `Position: ${candidate.positionTitle}`,
      '',
      'PROFESSIONAL SUMMARY:',
      ai.professionalSummary || '',
      '',
      'JOB-RELEVANT EXPERIENCE:',
      ai.jobRelevantExperience || '',
      '',
      'KEY STRENGTHS:',
      ...ai.keyStrengths.map((s) => `- ${s}`),
      '',
      'ITEMS REQUIRING VERIFICATION:',
      ...ai.verificationItems.map((v) => `- ${v}`),
      '',
      'SUGGESTED INTERVIEW QUESTIONS:',
      ...ai.interviewQuestions.map((q, i) => `${i + 1}. ${q}`),
      '',
      `NOTE: ${ai.aiLimitationsNote || ''}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      setCopiedAi(true);
      setTimeout(() => setCopiedAi(false), 2000);
    } catch {
      showToast('Copy failed — browser denied clipboard access.');
    }
  };

  const handleScheduleInterview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!candidate) return;
    setSavingInterview(true);
    setError(null);
    try {
      await api.scheduleInterview(candidate.id, {
        interviewType: ivType,
        scheduledAt: new Date(ivDateTime).toISOString(),
        interviewerName: ivInterviewer,
        remarks: ivRemarks,
        isFollowup: ivFollowup,
        updateStatus: ivUpdateStatus,
      });
      setShowInterviewForm(false);
      setIvDateTime('');
      setIvInterviewer('');
      setIvRemarks('');
      setIvFollowup(false);
      await loadCandidate();
      showToast('Interview scheduled and recorded in history.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to schedule interview.');
    } finally {
      setSavingInterview(false);
    }
  };

  const handleSaveInterviewFeedback = async (iv: InterviewRecord) => {
    try {
      await api.updateInterview(iv.id, {
        outcome: ivOutcomeDraft,
        feedback: ivFeedbackDraft,
        remarks: iv.remarks,
      });
      setEditingIvId(null);
      await loadCandidate();
      showToast('Interview feedback updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to update interview.');
    }
  };

  const handleDocumentUpload = async (file: File | undefined, docType: 'resume' | 'portfolio') => {
    if (!file || !candidate) return;
    try {
      await api.uploadDocument(candidate.id, file, docType);
      await loadCandidate();
      showToast(
        docType === 'resume'
          ? 'Resume replaced and queued for text extraction.'
          : 'Portfolio document attached.'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Document upload failed.');
    }
  };

  const openEditDetails = () => {
    if (!candidate) return;
    setEditForm({
      fullName: candidate.fullName,
      positionId: String(candidate.positionId),
      city: candidate.city,
      state: candidate.state,
      pinCode: candidate.pinCode,
      contactNumber: candidate.contactNumber,
      email: candidate.email,
      totalExperienceYears: String(candidate.totalExperienceYears),
      totalExperienceMonths: String(candidate.totalExperienceMonths),
      currentMonthlySalaryInr:
        candidate.currentMonthlySalaryInr !== null ? String(candidate.currentMonthlySalaryInr) : '',
      expectedMonthlySalaryInr:
        candidate.expectedMonthlySalaryInr !== null ? String(candidate.expectedMonthlySalaryInr) : '',
      noticePeriod: candidate.noticePeriod,
      customNoticePeriod: candidate.customNoticePeriod || '',
      portfolioLink: candidate.portfolioLink || '',
      additionalNotes: candidate.additionalNotes || '',
    });
    setEditingDetails(true);
  };

  const handleSaveEditDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!candidate) return;
    try {
      await api.updateCandidate(candidate.id, {
        ...editForm,
        positionId: Number(editForm.positionId),
        totalExperienceYears: Number(editForm.totalExperienceYears || 0),
        totalExperienceMonths: Number(editForm.totalExperienceMonths || 0),
        currentMonthlySalaryInr:
          editForm.currentMonthlySalaryInr.trim() !== ''
            ? Number(editForm.currentMonthlySalaryInr)
            : null,
        expectedMonthlySalaryInr:
          editForm.expectedMonthlySalaryInr.trim() !== ''
            ? Number(editForm.expectedMonthlySalaryInr)
            : null,
        isDraft: false,
      });
      setEditingDetails(false);
      await loadCandidate();
      showToast('Candidate details updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save edits.');
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 bg-white border border-zinc-200 rounded-xl animate-pulse" />
        <div className="h-96 bg-white border border-zinc-200 rounded-xl animate-pulse" />
      </div>
    );
  }

  if (!candidate) {
    return (
      <div className="bg-white border border-zinc-200 rounded-xl p-8 text-center">
        <p className="text-sm text-red-700">{error || 'Candidate not found.'}</p>
        <button
          type="button"
          onClick={onBack}
          className="mt-4 px-4 py-2 text-sm font-medium text-zinc-700 border border-zinc-300 rounded-lg cursor-pointer"
        >
          Back to Candidates
        </button>
      </div>
    );
  }

  const resumes = candidate.documents.filter((d) => d.docType === 'resume');
  const portfolios = candidate.documents.filter((d) => d.docType === 'portfolio');
  const ai = candidate.latestAnalysis;

  return (
    <div className="space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Candidates
          </button>
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="text-2xl font-semibold text-zinc-900">{candidate.fullName}</h1>
            <span className="font-mono text-sm text-zinc-500">{candidate.candidateCode}</span>
            <span className={`text-sm font-semibold ${statusTextColor(candidate.status)}`}>
              · {candidate.status}
            </span>
          </div>
          <p className="text-sm text-zinc-500 mt-0.5">
            Applied for <span className="text-zinc-800 font-medium">{candidate.positionTitle}</span> (
            {candidate.department}) · Submitted{' '}
            {new Date(candidate.submittedAt).toLocaleString('en-IN')} by {candidate.createdByName}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={openEditDetails}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-700 bg-white border border-zinc-300 hover:bg-zinc-50 rounded-lg cursor-pointer"
          >
            <Edit3 className="w-3.5 h-3.5" /> Edit Profile
          </button>
          {currentUser.role === 'admin' && (
            <button
              type="button"
              onClick={async () => {
                await api.archiveCandidate(candidate.id);
                onBack();
              }}
              className="px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg cursor-pointer"
            >
              Archive
            </button>
          )}
        </div>
      </div>

      {banner && (
        <div
          role="status"
          className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800"
        >
          {banner}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Main Column */}
        <div className="lg:col-span-8 space-y-6">
          {/* Candidate Details Grid */}
          <section className="bg-white border border-zinc-200 rounded-xl p-6">
            <h2 className="text-base font-semibold text-zinc-900 pb-3 border-b border-zinc-100">
              Candidate Overview
            </h2>
            <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4 text-sm">
              <div>
                <dt className="text-xs text-zinc-500">Current Location</dt>
                <dd className="font-medium text-zinc-900 mt-0.5">
                  {[candidate.city, candidate.state, candidate.pinCode].filter(Boolean).join(', ') || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Mobile Number</dt>
                <dd className="font-mono text-zinc-900 mt-0.5">
                  {formatIndianMobile(candidate.contactNumber)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Email Address</dt>
                <dd className="text-zinc-900 mt-0.5 break-all">{candidate.email || 'Not provided'}</dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Total Experience</dt>
                <dd className="font-mono tabular-nums text-zinc-900 mt-0.5">
                  {formatExperience(candidate.totalExperienceYears, candidate.totalExperienceMonths)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Current Monthly Gross</dt>
                <dd className="font-mono tabular-nums text-zinc-900 mt-0.5">
                  {formatInr(candidate.currentMonthlySalaryInr)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Expected Monthly Gross</dt>
                <dd className="font-mono tabular-nums font-semibold text-zinc-900 mt-0.5">
                  {formatInr(candidate.expectedMonthlySalaryInr)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Notice Period</dt>
                <dd className="font-medium text-zinc-900 mt-0.5">
                  {displayNoticePeriod(candidate.noticePeriod, candidate.customNoticePeriod)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Application Source</dt>
                <dd className="text-zinc-800 mt-0.5">
                  {candidate.source === 'self_submission' ? 'Candidate Self-Submission' : 'HR Registration'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-zinc-500">Privacy Consent</dt>
                <dd className="text-zinc-800 mt-0.5">
                  {candidate.consentGiven ? 'Recorded' : 'Pending'}
                </dd>
              </div>
            </dl>

            {candidate.additionalNotes && (
              <div className="mt-5 pt-4 border-t border-zinc-100">
                <div className="text-xs text-zinc-500 mb-1">Candidate / Registration Notes</div>
                <p className="text-sm text-zinc-700 whitespace-pre-wrap">{candidate.additionalNotes}</p>
              </div>
            )}
          </section>

          {/* Local Ollama AI Resume Analysis */}
          <section className="bg-white border border-zinc-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-100 pb-4">
              <div>
                <h2 className="text-base font-semibold text-zinc-900">
                  Local Ollama AI Resume Analysis
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Status:{' '}
                  <span className="font-semibold text-zinc-800">
                    {ai ? ai.status : 'Not Generated'}
                  </span>
                  {ai?.modelName ? ` · Model: ${ai.modelName}` : ''}
                  {ai?.completedAt
                    ? ` · Completed ${new Date(ai.completedAt).toLocaleString('en-IN')}`
                    : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {ai?.status === 'Completed' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setAiTab('summary')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                        aiTab === 'summary'
                          ? 'text-[#EA580C] bg-orange-50/60 border-orange-200'
                          : 'text-zinc-700 bg-white border-zinc-300 hover:bg-zinc-50'
                      }`}
                    >
                      View AI Analysis
                    </button>
                    <button
                      type="button"
                      onClick={() => setAiTab('questions')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                        aiTab === 'questions'
                          ? 'text-[#EA580C] bg-orange-50/60 border-orange-200'
                          : 'text-zinc-700 bg-white border-zinc-300 hover:bg-zinc-50'
                      }`}
                    >
                      Suggested Interview Questions
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyAiSummary}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-300 hover:bg-zinc-50 rounded-lg cursor-pointer"
                    >
                      {copiedAi ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedAi ? 'Copied' : 'Copy Summary'}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={triggeringAi || resumes.length === 0}
                  onClick={handleTriggerAi}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${triggeringAi ? 'animate-spin' : ''}`} />
                  {!ai
                    ? 'Generate AI Summary'
                    : ai.status === 'Failed'
                    ? 'Retry Analysis'
                    : 'Regenerate Summary'}
                </button>
              </div>
            </div>

            {!ai && (
              <div className="py-6 text-sm text-zinc-500">
                No AI resume analysis has been run yet. Click <strong>Generate AI Summary</strong> to process the uploaded resume using local Ollama.
              </div>
            )}

            {ai && (ai.status === 'Pending' || ai.status === 'Processing') && (
              <div className="py-6 px-4 bg-zinc-50 border border-zinc-200 rounded-lg text-sm text-zinc-700">
                <div className="font-medium">
                  {ai.status === 'Pending'
                    ? 'Queued for local Ollama processing...'
                    : `Analyzing resume with local Ollama (${ai.modelName})...`}
                </div>
                <p className="text-xs text-zinc-500 mt-1">
                  Running asynchronously in the backend queue so HR workflows stay responsive. This section updates automatically.
                </p>
              </div>
            )}

            {ai && ai.status === 'Manual Review Required' && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Manual Review Required</div>
                  <p className="text-xs mt-1 leading-relaxed">
                    {ai.errorMessage ||
                      'This resume appears to be a scanned image or non-text document. Per INGRAIN policy, iResume never invents missing resume text. Please preview the original PDF directly.'}
                  </p>
                </div>
              </div>
            )}

            {ai && ai.status === 'Failed' && (
              <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-900 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">Local Ollama Processing Failed</div>
                  <p className="text-xs mt-1 leading-relaxed">
                    {ai.errorMessage ||
                      'Could not reach local Ollama service. Verify Ollama is running in AI Settings and click Retry Analysis.'}
                  </p>
                </div>
              </div>
            )}

            {ai && ai.status === 'Completed' && (
              <div className="space-y-5">
                {/* Human Oversight Banner */}
                <div className="rounded-lg bg-amber-50/80 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <strong className="font-semibold">AI Generated — Verify Before Use.</strong>{' '}
                    Summaries and extracted details are generated locally by Ollama ({ai.modelName || 'qwen3:4b'}) to assist HR screening and must be verified against the original resume before any recruitment decision.
                  </div>
                </div>

                {/* Interactive Segmented Tabs */}
                <div className="flex flex-wrap items-center gap-1 p-1 bg-zinc-100 rounded-lg w-fit">
                  {(
                    [
                      ['summary', 'Resume Analysis'],
                      ['extracted', 'Extracted Information'],
                      ['questions', `Interview Questions (${ai.interviewQuestions.length})`],
                      ['compare', 'Compare Form vs Resume'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setAiTab(key)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                        aiTab === key
                          ? 'bg-white text-zinc-900 shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {aiTab === 'summary' && (
                  <div className="space-y-5 text-sm">
                    <div>
                      <h3 className="text-xs font-semibold text-zinc-500 mb-1.5">
                        Candidate Professional Summary
                      </h3>
                      <p className="text-zinc-800 leading-relaxed">{ai.professionalSummary}</p>
                    </div>

                    <div className="pt-4 border-t border-zinc-100">
                      <h3 className="text-xs font-semibold text-zinc-500 mb-1.5">
                        Job-Relevant Experience ({candidate.positionTitle})
                      </h3>
                      <p className="text-zinc-800 leading-relaxed">{ai.jobRelevantExperience}</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-zinc-100">
                      <div>
                        <h3 className="text-xs font-semibold text-zinc-500 mb-2">Key Strengths</h3>
                        {ai.keyStrengths.length === 0 ? (
                          <p className="text-xs text-zinc-400">No specific strengths extracted.</p>
                        ) : (
                          <ul className="space-y-1.5 text-zinc-700 list-disc pl-4">
                            {ai.keyStrengths.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div>
                        <h3 className="text-xs font-semibold text-zinc-500 mb-2">
                          Information Requiring Verification
                        </h3>
                        {ai.verificationItems.length === 0 ? (
                          <p className="text-xs text-zinc-400">No verification gaps flagged.</p>
                        ) : (
                          <ul className="space-y-1.5 text-zinc-700 list-disc pl-4">
                            {ai.verificationItems.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {aiTab === 'extracted' && ai.extractedInfo && (
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                    <div>
                      <dt className="text-xs text-zinc-500">Extracted Name</dt>
                      <dd className="text-zinc-900 font-medium mt-0.5">
                        {ai.extractedInfo.candidateName || 'Not stated'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-zinc-500">Current / Most Recent Title</dt>
                      <dd className="text-zinc-900 font-medium mt-0.5">
                        {ai.extractedInfo.currentJobTitle || 'Not stated'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-zinc-500">Extracted Experience</dt>
                      <dd className="text-zinc-900 mt-0.5">
                        {ai.extractedInfo.totalExperience || 'Not stated'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-zinc-500">Previous Companies</dt>
                      <dd className="text-zinc-800 mt-0.5">
                        {ai.extractedInfo.previousCompanies.join(' · ') || 'None extracted'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-zinc-500">Education</dt>
                      <dd className="text-zinc-800 mt-0.5">
                        {ai.extractedInfo.education.join('; ') || 'None extracted'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-zinc-500">Qualifications &amp; Certifications</dt>
                      <dd className="text-zinc-800 mt-0.5">
                        {[...ai.extractedInfo.qualifications, ...ai.extractedInfo.certifications].join(
                          ' · '
                        ) || 'None extracted'}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-zinc-500">Technical Skills</dt>
                      <dd className="text-zinc-800 mt-0.5">
                        {ai.extractedInfo.technicalSkills.join(' · ') || 'None extracted'}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-zinc-500">Software Knowledge</dt>
                      <dd className="text-zinc-800 mt-0.5">
                        {ai.extractedInfo.softwareKnowledge.join(' · ') || 'None extracted'}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-zinc-500">Relevant Project Experience</dt>
                      <dd className="text-zinc-800 mt-1">
                        {ai.extractedInfo.relevantProjectExperience.length > 0 ? (
                          <ul className="list-disc pl-4 space-y-1">
                            {ai.extractedInfo.relevantProjectExperience.map((p, i) => (
                              <li key={i}>{p}</li>
                            ))}
                          </ul>
                        ) : (
                          'None extracted'
                        )}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-xs text-zinc-500">Employment History</dt>
                      <dd className="text-zinc-800 mt-1">
                        {ai.extractedInfo.employmentHistory.length > 0 ? (
                          <ul className="list-disc pl-4 space-y-1">
                            {ai.extractedInfo.employmentHistory.map((h, i) => (
                              <li key={i}>{h}</li>
                            ))}
                          </ul>
                        ) : (
                          'None extracted'
                        )}
                      </dd>
                    </div>
                  </dl>
                )}

                {aiTab === 'questions' && (
                  <ol className="space-y-2.5 text-sm text-zinc-800 list-decimal pl-5">
                    {ai.interviewQuestions.map((q, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {q}
                      </li>
                    ))}
                  </ol>
                )}

                {aiTab === 'compare' && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-zinc-200 text-zinc-500">
                          <th className="py-2 pr-4 font-semibold">Field</th>
                          <th className="py-2 pr-4 font-semibold">Submitted Form</th>
                          <th className="py-2 pr-4 font-semibold">Extracted Resume</th>
                          <th className="py-2 font-semibold">HR Check</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {ai.discrepancies.map((row, idx) => (
                          <tr key={idx}>
                            <td className="py-2.5 pr-4 font-medium text-zinc-900">{row.field}</td>
                            <td className="py-2.5 pr-4 text-zinc-700">{row.submittedValue}</td>
                            <td className="py-2.5 pr-4 text-zinc-700">{row.resumeValue}</td>
                            <td className="py-2.5 text-zinc-600">
                              <span
                                className={
                                  row.status === 'mismatch'
                                    ? 'text-red-700 font-semibold'
                                    : row.status === 'match'
                                    ? 'text-emerald-700 font-medium'
                                    : 'text-amber-700 font-medium'
                                }
                              >
                                {row.note}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="pt-3 border-t border-zinc-100 text-xs text-zinc-500 leading-relaxed">
                  <strong>AI Limitations &amp; Human Oversight:</strong> {ai.aiLimitationsNote}
                </div>
              </div>
            )}
          </section>

          {/* Interview Management */}
          <section className="bg-white border border-zinc-200 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between gap-4 border-b border-zinc-100 pb-3">
              <div>
                <h2 className="text-base font-semibold text-zinc-900">Interview History &amp; Scheduling</h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Schedule Telephonic, Video Call, or Physical interviews and record feedback.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowInterviewForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-zinc-900 hover:bg-zinc-800 rounded-lg cursor-pointer"
              >
                <Calendar className="w-3.5 h-3.5" />
                {showInterviewForm ? 'Close Form' : 'Schedule Interview'}
              </button>
            </div>

            {showInterviewForm && (
              <form
                onSubmit={handleScheduleInterview}
                className="p-4 bg-zinc-50 border border-zinc-200 rounded-xl space-y-4 text-sm"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="iv-type" className="block text-xs font-medium text-zinc-700 mb-1">
                      Interview Type *
                    </label>
                    <select
                      id="iv-type"
                      value={ivType}
                      onChange={(e) => setIvType(e.target.value as typeof ivType)}
                      className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg bg-white"
                    >
                      {INTERVIEW_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="iv-datetime" className="block text-xs font-medium text-zinc-700 mb-1">
                      Date &amp; Time *
                    </label>
                    <input
                      id="iv-datetime"
                      type="datetime-local"
                      required
                      value={ivDateTime}
                      onChange={(e) => setIvDateTime(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono border border-zinc-300 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="iv-interviewer" className="block text-xs font-medium text-zinc-700 mb-1">
                      Assigned Interviewer *
                    </label>
                    <input
                      id="iv-interviewer"
                      type="text"
                      required
                      value={ivInterviewer}
                      onChange={(e) => setIvInterviewer(e.target.value)}
                      placeholder="e.g., Ar. Siddharth Rao"
                      className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="iv-remarks" className="block text-xs font-medium text-zinc-700 mb-1">
                    Interview Remarks / Agenda
                  </label>
                  <textarea
                    id="iv-remarks"
                    rows={2}
                    value={ivRemarks}
                    onChange={(e) => setIvRemarks(e.target.value)}
                    placeholder="Meeting link, studio cabin, or portfolio review focus..."
                    className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg bg-white"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-700">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ivFollowup}
                        onChange={(e) => setIvFollowup(e.target.checked)}
                      />
                      Mark as Follow-up Interview
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={ivUpdateStatus}
                        onChange={(e) => setIvUpdateStatus(e.target.checked)}
                      />
                      Update status to Interview Scheduled
                    </label>
                  </div>
                  <button
                    type="submit"
                    disabled={savingInterview}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] rounded-lg cursor-pointer"
                  >
                    {savingInterview ? 'Scheduling...' : 'Save Interview'}
                  </button>
                </div>
              </form>
            )}

            {candidate.interviews.length === 0 ? (
              <p className="text-sm text-zinc-500">No interviews recorded for this candidate yet.</p>
            ) : (
              <div className="divide-y divide-zinc-100">
                {candidate.interviews.map((iv) => (
                  <div key={iv.id} className="py-4 first:pt-0 last:pb-0 space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="text-sm font-semibold text-zinc-900">
                        {iv.interviewType}
                        {iv.isFollowup ? ' (Follow-up)' : ''} ·{' '}
                        <span className="font-normal text-zinc-700">{iv.interviewerName}</span>
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        <span className="font-mono text-zinc-600">
                          {new Date(iv.scheduledAt).toLocaleString('en-IN')}
                        </span>
                        <span className="font-semibold text-zinc-800">{iv.outcome}</span>
                      </div>
                    </div>
                    {iv.remarks && <p className="text-xs text-zinc-600">Agenda: {iv.remarks}</p>}
                    {iv.feedback && (
                      <p className="text-xs text-zinc-800 bg-zinc-50 px-3 py-2 rounded-lg">
                        <strong>Feedback:</strong> {iv.feedback}
                      </p>
                    )}

                    {editingIvId === iv.id ? (
                      <div className="pt-2 space-y-2">
                        <div className="flex items-center gap-2">
                          <select
                            value={ivOutcomeDraft}
                            onChange={(e) => setIvOutcomeDraft(e.target.value)}
                            className="px-2.5 py-1.5 text-xs border border-zinc-300 rounded-md bg-white"
                          >
                            {INTERVIEW_OUTCOMES.map((o) => (
                              <option key={o} value={o}>
                                {o}
                              </option>
                            ))}
                          </select>
                        </div>
                        <textarea
                          rows={2}
                          value={ivFeedbackDraft}
                          onChange={(e) => setIvFeedbackDraft(e.target.value)}
                          placeholder="Record technical evaluation, design test remarks, and recommendation..."
                          className="w-full px-3 py-1.5 text-xs border border-zinc-300 rounded-lg"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSaveInterviewFeedback(iv)}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-[#EA580C] rounded-md cursor-pointer"
                          >
                            Save Feedback
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingIvId(null)}
                            className="px-2.5 py-1.5 text-xs text-zinc-600 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingIvId(iv.id);
                          setIvFeedbackDraft(iv.feedback || '');
                          setIvOutcomeDraft(iv.outcome);
                        }}
                        className="text-xs font-medium text-[#EA580C] hover:underline cursor-pointer"
                      >
                        Record / Update Feedback
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Sidebar Column */}
        <div className="lg:col-span-4 space-y-6">
          {/* Recruitment Status Control */}
          <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3.5">
            <h2 className="text-sm font-semibold text-zinc-900">Recruitment Status</h2>
            <div>
              <label htmlFor="profile-status-select" className="block text-xs text-zinc-500 mb-1">
                Pipeline Stage
              </label>
              <select
                id="profile-status-select"
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg bg-white focus:border-[#EA580C] focus:outline-none"
              >
                {APPLICATION_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="profile-status-remark" className="block text-xs text-zinc-500 mb-1">
                Status Change Remark
              </label>
              <input
                id="profile-status-remark"
                type="text"
                value={statusRemark}
                onChange={(e) => setStatusRemark(e.target.value)}
                placeholder="Reason for stage change..."
                className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
              />
            </div>
            <button
              type="button"
              disabled={savingStatus || selectedStatus === candidate.status}
              onClick={handleStatusSave}
              className="w-full py-2 px-4 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-40 rounded-lg transition-colors cursor-pointer"
            >
              {savingStatus ? 'Updating...' : 'Update Status'}
            </button>
          </section>

          {/* Documents Panel */}
          <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900">Resume &amp; Portfolio</h2>
              <input
                ref={resumeReplaceRef}
                type="file"
                accept=".pdf,.docx"
                onChange={(e) => void handleDocumentUpload(e.target.files?.[0], 'resume')}
                className="hidden"
              />
              <input
                ref={portfolioUploadRef}
                type="file"
                accept=".pdf,.docx,.pptx,.jpg,.jpeg,.png"
                onChange={(e) => void handleDocumentUpload(e.target.files?.[0], 'portfolio')}
                className="hidden"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-zinc-500">Resume</span>
                <button
                  type="button"
                  onClick={() => resumeReplaceRef.current?.click()}
                  className="text-xs font-semibold text-[#EA580C] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Upload className="w-3 h-3" /> {resumes.length > 0 ? 'Replace' : 'Upload'}
                </button>
              </div>
              {resumes.length === 0 ? (
                <p className="text-xs text-zinc-400">No resume uploaded.</p>
              ) : (
                <div className="space-y-2">
                  {resumes.map((doc) => (
                    <div
                      key={doc.id}
                      className="p-3 border border-zinc-200 rounded-lg bg-zinc-50/50 space-y-2"
                    >
                      <div className="flex items-start gap-2">
                        <FileText className="w-4 h-4 text-[#EA580C] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-zinc-900 truncate">
                            {doc.originalFilename}
                          </div>
                          <div className="text-[11px] font-mono text-zinc-500">
                            {formatFileSize(doc.sizeBytes)} · Text: {doc.extractionStatus}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        {doc.originalFilename.toLowerCase().endsWith('.pdf') && (
                          <button
                            type="button"
                            disabled={loadingDocId === doc.id}
                            onClick={() => void openPreviewDoc(doc)}
                            className="font-semibold text-[#EA580C] hover:underline cursor-pointer disabled:opacity-50"
                          >
                            {loadingDocId === doc.id ? 'Loading...' : 'Preview PDF'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={loadingDocId === doc.id}
                          onClick={() => void downloadDoc(doc.id, doc.originalFilename)}
                          className="font-medium text-zinc-700 hover:text-zinc-900 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" /> Download
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-zinc-100">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-zinc-500">Portfolio Attachments</span>
                <button
                  type="button"
                  onClick={() => portfolioUploadRef.current?.click()}
                  className="text-xs font-semibold text-[#EA580C] hover:underline cursor-pointer"
                >
                  + Add File
                </button>
              </div>
              {portfolios.length === 0 ? (
                <p className="text-xs text-zinc-400">No portfolio files attached.</p>
              ) : (
                <div className="space-y-2">
                  {portfolios.map((doc) => (
                    <div
                      key={doc.id}
                      className="p-2.5 border border-zinc-200 rounded-lg text-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-zinc-800 truncate">{doc.originalFilename}</div>
                        <div className="font-mono text-[11px] text-zinc-400">
                          {formatFileSize(doc.sizeBytes)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {(doc.mimeType.startsWith('image/') ||
                          doc.originalFilename.toLowerCase().endsWith('.pdf')) && (
                          <button
                            type="button"
                            disabled={loadingDocId === doc.id}
                            onClick={() => void openPreviewDoc(doc)}
                            className="text-[#EA580C] font-medium cursor-pointer disabled:opacity-50"
                          >
                            {loadingDocId === doc.id ? 'Loading...' : 'Preview'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={loadingDocId === doc.id}
                          onClick={() => void downloadDoc(doc.id, doc.originalFilename)}
                          className="text-zinc-700 hover:text-zinc-900 cursor-pointer disabled:opacity-50"
                        >
                          Download
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {candidate.portfolioLink && (
              <div className="pt-3 border-t border-zinc-100">
                <div className="text-xs font-medium text-zinc-500 mb-1.5">External Portfolio Link</div>
                <a
                  href={candidate.portfolioLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2 px-3 text-xs font-semibold text-zinc-800 bg-zinc-50 border border-zinc-200 hover:bg-zinc-100 rounded-lg inline-flex items-center justify-between gap-2"
                >
                  <span className="truncate">{candidate.portfolioLink}</span>
                  <span className="inline-flex items-center gap-1 text-[#EA580C] shrink-0">
                    Open Portfolio <ExternalLink className="w-3.5 h-3.5" />
                  </span>
                </a>
              </div>
            )}
          </section>

          {/* Internal HR Remarks */}
          <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-zinc-900">Internal HR Remarks</h2>
            <textarea
              rows={3}
              value={hrRemarks}
              onChange={(e) => setHrRemarks(e.target.value)}
              placeholder="Private HR screening notes, compensation negotiation details, or reference checks..."
              aria-label="Internal HR remarks"
              className="w-full px-3 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
            />
            <button
              type="button"
              disabled={savingRemarks}
              onClick={handleSaveRemarks}
              className="px-3.5 py-1.5 text-xs font-semibold text-zinc-800 bg-zinc-100 hover:bg-zinc-200 rounded-lg cursor-pointer"
            >
              {savingRemarks ? 'Saving...' : 'Save HR Remarks'}
            </button>
          </section>

          {/* Status History & Activity Timeline */}
          <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-zinc-900">Status History</h2>
            <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
              {candidate.statusHistory.map((h) => (
                <div key={h.id} className="text-xs border-b border-zinc-100 pb-2.5 last:border-0">
                  <div className="font-medium text-zinc-900">
                    {h.previousStatus ? `${h.previousStatus} → ` : ''}
                    <span className={statusTextColor(h.newStatus)}>{h.newStatus}</span>
                  </div>
                  {h.remarks && <div className="text-zinc-600 mt-0.5">{h.remarks}</div>}
                  <div className="text-[11px] text-zinc-400 font-mono mt-1">
                    {h.changedByName} · {new Date(h.changedAt).toLocaleString('en-IN')}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      {/* Document Preview Modal */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-zinc-900/60 flex items-center justify-center p-4"
          onClick={closePreviewDoc}
        >
          <div
            className="bg-white rounded-2xl w-full max-w-4xl h-[84vh] flex flex-col overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center justify-between gap-4">
              <span className="text-sm font-semibold text-zinc-900 truncate">{previewDoc.name}</span>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => void downloadDoc(previewDoc.id, previewDoc.name)}
                  className="text-xs font-semibold text-[#EA580C] hover:underline cursor-pointer"
                >
                  Download
                </button>
                <button
                  type="button"
                  onClick={closePreviewDoc}
                  className="text-xs font-semibold text-zinc-600 hover:text-zinc-900 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
            <div className="flex-1 bg-zinc-100 p-3">
              {previewDoc.mime.startsWith('image/') ? (
                <div className="w-full h-full flex items-center justify-center">
                  <img
                    src={previewDoc.blobUrl}
                    alt={previewDoc.name}
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
              ) : (
                <iframe
                  src={previewDoc.blobUrl}
                  title={previewDoc.name}
                  className="w-full h-full bg-white rounded border border-zinc-200"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Edit Candidate Details Modal */}
      {editingDetails && (
        <div
          className="fixed inset-0 z-50 bg-zinc-900/60 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setEditingDetails(false)}
        >
          <div
            className="bg-white rounded-2xl w-full max-w-2xl p-6 shadow-xl my-8"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold text-zinc-900 mb-4">Edit Candidate Details</h2>
            <form onSubmit={handleSaveEditDetails} className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={editForm.fullName || ''}
                    onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Applied Position *</label>
                  <select
                    value={editForm.positionId || ''}
                    onChange={(e) => setEditForm({ ...editForm, positionId: e.target.value })}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
                  >
                    {positions.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">City *</label>
                  <input
                    type="text"
                    required
                    value={editForm.city || ''}
                    onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">State *</label>
                  <input
                    type="text"
                    required
                    value={editForm.state || ''}
                    onChange={(e) => setEditForm({ ...editForm, state: e.target.value })}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Mobile *</label>
                  <input
                    type="text"
                    required
                    value={editForm.contactNumber || ''}
                    onChange={(e) => setEditForm({ ...editForm, contactNumber: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={editForm.email || ''}
                    onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Current Salary (INR)
                  </label>
                  <input
                    type="number"
                    value={editForm.currentMonthlySalaryInr || ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, currentMonthlySalaryInr: e.target.value })
                    }
                    className="w-full px-3 py-2 font-mono border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Expected Salary (INR)
                  </label>
                  <input
                    type="number"
                    value={editForm.expectedMonthlySalaryInr || ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, expectedMonthlySalaryInr: e.target.value })
                    }
                    className="w-full px-3 py-2 font-mono border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Notice Period</label>
                  <select
                    value={editForm.noticePeriod || '30 Days'}
                    onChange={(e) => setEditForm({ ...editForm, noticePeriod: e.target.value })}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
                  >
                    {NOTICE_PERIOD_OPTIONS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">Portfolio Link</label>
                  <input
                    type="url"
                    value={editForm.portfolioLink || ''}
                    onChange={(e) => setEditForm({ ...editForm, portfolioLink: e.target.value })}
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setEditingDetails(false)}
                  className="px-4 py-2 text-xs font-medium text-zinc-700 border border-zinc-300 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] rounded-lg cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
