import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  LogIn,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  NOTICE_PERIOD_OPTIONS,
  type DuplicateMatch,
  type JobPosition,
} from '../shared/types';
import { formatFileSize, validateCandidatePayload } from '../shared/validation';

interface CandidateFormViewProps {
  mode: 'hr' | 'public';
  onCandidateCreated?: (candidateId: number) => void;
  onOpenExistingCandidate?: (candidateId: number) => void;
  onOpenHrLogin?: () => void;
}

const INITIAL_FORM = {
  fullName: '',
  positionId: 0,
  city: '',
  state: 'Maharashtra',
  pinCode: '',
  contactNumber: '',
  email: '',
  totalExperienceYears: '0',
  totalExperienceMonths: '0',
  currentMonthlySalaryInr: '',
  expectedMonthlySalaryInr: '',
  noticePeriod: '30 Days',
  customNoticePeriod: '',
  portfolioLink: '',
  additionalNotes: '',
  consentGiven: false,
};

export function CandidateFormView({
  mode,
  onCandidateCreated,
  onOpenExistingCandidate,
  onOpenHrLogin,
}: CandidateFormViewProps) {
  const [form, setForm] = useState(INITIAL_FORM);
  const [honeypot, setHoneypot] = useState('');
  const [positions, setPositions] = useState<Pick<JobPosition, 'id' | 'title' | 'department'>[]>([]);
  const [positionSearch, setPositionSearch] = useState('');
  const [positionDropdownOpen, setPositionDropdownOpen] = useState(false);
  const [addingPosition, setAddingPosition] = useState(false);
  const [newPosTitle, setNewPosTitle] = useState('');
  const [newPosDept, setNewPosDept] = useState('Architecture');

  const [resumeFile, setResumeFile] = useState<File | null>(null);
  const [resumePreviewUrl, setResumePreviewUrl] = useState<string | null>(null);
  const [portfolioFiles, setPortfolioFiles] = useState<{ file: File; url: string }[]>([]);
  const [dragActive, setDragActive] = useState(false);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [previewModal, setPreviewModal] = useState<{ url: string; name: string; mime: string } | null>(
    null
  );

  const [confirmation, setConfirmation] = useState<{
    message: string;
    candidateCode: string;
    candidateId?: number;
    submittedAt: string;
    isDraft: boolean;
  } | null>(null);

  const resumeInputRef = useRef<HTMLInputElement>(null);
  const portfolioInputRef = useRef<HTMLInputElement>(null);
  const positionContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        positionContainerRef.current &&
        !positionContainerRef.current.contains(e.target as Node)
      ) {
        setPositionDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    const loader = mode === 'public' ? api.getPublicPositions : api.getPositions;
    loader()
      .then((res) => {
        const list = res.positions.filter((p) => ('isActive' in p ? p.isActive !== false : true));
        setPositions(list);
      })
      .catch(() => {
        setFormError('Unable to load available job positions.');
      });
  }, [mode]);

  useEffect(() => {
    return () => {
      if (resumePreviewUrl) URL.revokeObjectURL(resumePreviewUrl);
      portfolioFiles.forEach((pf) => URL.revokeObjectURL(pf.url));
    };
  }, [resumePreviewUrl, portfolioFiles]);

  // Duplicate check in HR mode when mobile or email changes
  useEffect(() => {
    if (mode !== 'hr') return;
    const digits = form.contactNumber.replace(/\D/g, '');
    if (digits.length < 10 && !form.email.includes('@')) {
      setDuplicates([]);
      return;
    }
    const timer = setTimeout(() => {
      api
        .checkDuplicate({
          fullName: form.fullName,
          contactNumber: form.contactNumber,
          email: form.email,
          city: form.city,
        })
        .then((res) => setDuplicates(res.duplicates))
        .catch(() => {});
    }, 350);
    return () => clearTimeout(timer);
  }, [mode, form.contactNumber, form.email, form.fullName, form.city]);

  const selectedPosition = positions.find((p) => p.id === form.positionId);

  const filteredPositions = useMemo(() => {
    const q = positionSearch.trim().toLowerCase();
    if (!q) return positions;
    return positions.filter(
      (p) => p.title.toLowerCase().includes(q) || p.department.toLowerCase().includes(q)
    );
  }, [positions, positionSearch]);

  const handleResumeSelect = (file: File | undefined | null) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['pdf', 'docx'].includes(ext)) {
      setErrors((prev) => ({ ...prev, resume: 'Resume must be a PDF or DOCX file.' }));
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setErrors((prev) => ({ ...prev, resume: 'Resume file exceeds 15 MB limit.' }));
      return;
    }
    if (resumePreviewUrl) URL.revokeObjectURL(resumePreviewUrl);
    setResumeFile(file);
    setResumePreviewUrl(URL.createObjectURL(file));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.resume;
      return next;
    });
  };

  const handlePortfolioAdd = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const allowed = new Set(['pdf', 'docx', 'pptx', 'jpg', 'jpeg', 'png']);
    const added: { file: File; url: string }[] = [];
    for (const file of Array.from(files)) {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      if (!allowed.has(ext)) {
        setFormError(`Unsupported portfolio format: ${file.name}. Use PDF, DOCX, PPTX, JPG, or PNG.`);
        continue;
      }
      if (file.size > 15 * 1024 * 1024) {
        setFormError(`${file.name} exceeds the 15 MB limit.`);
        continue;
      }
      added.push({ file, url: URL.createObjectURL(file) });
    }
    setPortfolioFiles((prev) => [...prev, ...added].slice(0, 5));
  };

  const handleQuickAddPosition = async () => {
    if (!newPosTitle.trim()) return;
    try {
      const res = await api.createPosition({
        title: newPosTitle.trim(),
        department: newPosDept.trim() || 'Architecture',
        minExperienceYears: 0,
        description: `Studio role for ${newPosTitle.trim()} at INGRAIN Architects.`,
        mandatorySkills: [],
        preferredSkills: [],
      });
      setPositions((prev) => [...prev, res.position]);
      setForm((prev) => ({ ...prev, positionId: res.position.id }));
      setPositionSearch('');
      setAddingPosition(false);
      setPositionDropdownOpen(false);
      setNewPosTitle('');
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to add job position.');
    }
  };

  const handleClear = () => {
    if (resumePreviewUrl) URL.revokeObjectURL(resumePreviewUrl);
    portfolioFiles.forEach((pf) => URL.revokeObjectURL(pf.url));
    setForm(INITIAL_FORM);
    setPositionSearch('');
    setResumeFile(null);
    setResumePreviewUrl(null);
    setPortfolioFiles([]);
    setErrors({});
    setFormError(null);
    setDuplicates([]);
    setAllowDuplicate(false);
  };

  const submitForm = async (isDraft: boolean) => {
    setFormError(null);
    const payload = {
      fullName: form.fullName,
      positionId: form.positionId,
      city: form.city,
      state: form.state,
      pinCode: form.pinCode,
      contactNumber: form.contactNumber,
      email: form.email,
      totalExperienceYears: Number(form.totalExperienceYears || 0),
      totalExperienceMonths: Number(form.totalExperienceMonths || 0),
      currentMonthlySalaryInr:
        form.currentMonthlySalaryInr.trim() !== '' ? Number(form.currentMonthlySalaryInr) : null,
      expectedMonthlySalaryInr:
        form.expectedMonthlySalaryInr.trim() !== '' ? Number(form.expectedMonthlySalaryInr) : null,
      noticePeriod: form.noticePeriod,
      customNoticePeriod: form.customNoticePeriod,
      portfolioLink: form.portfolioLink,
      additionalNotes: form.additionalNotes,
      consentGiven: form.consentGiven,
      isDraft,
    };

    const validation = validateCandidatePayload(payload);
    if (!isDraft && !resumeFile) {
      validation.valid = false;
      validation.errors.resume = 'Resume upload (PDF or DOCX) is mandatory.';
    }

    if (!validation.valid) {
      setErrors(validation.errors);
      setFormError('Please review and complete the highlighted mandatory fields.');
      return;
    }

    setErrors({});
    setSubmitting(true);

    try {
      const fd = new FormData();
      fd.append('fullName', payload.fullName);
      fd.append('positionId', String(payload.positionId));
      fd.append('city', payload.city);
      fd.append('state', payload.state);
      fd.append('pinCode', payload.pinCode);
      fd.append('contactNumber', payload.contactNumber);
      fd.append('email', payload.email);
      fd.append('totalExperienceYears', String(payload.totalExperienceYears));
      fd.append('totalExperienceMonths', String(payload.totalExperienceMonths));
      if (payload.currentMonthlySalaryInr !== null) {
        fd.append('currentMonthlySalaryInr', String(payload.currentMonthlySalaryInr));
      }
      if (payload.expectedMonthlySalaryInr !== null) {
        fd.append('expectedMonthlySalaryInr', String(payload.expectedMonthlySalaryInr));
      }
      fd.append('noticePeriod', payload.noticePeriod);
      fd.append('customNoticePeriod', payload.customNoticePeriod);
      fd.append('portfolioLink', payload.portfolioLink);
      fd.append('additionalNotes', payload.additionalNotes);
      fd.append('consentGiven', String(payload.consentGiven));
      fd.append('isDraft', String(isDraft));
      if (mode === 'public' && honeypot) fd.append('companyWebsite', honeypot);
      if (allowDuplicate) fd.append('allowDuplicate', 'true');
      if (resumeFile) fd.append('resume', resumeFile);
      portfolioFiles.forEach((pf) => fd.append('portfolios', pf.file));

      if (mode === 'public') {
        const res = await api.submitPublicApplication(fd);
        setConfirmation({
          message: res.message,
          candidateCode: res.candidateCode,
          submittedAt: res.submittedAt,
          isDraft: false,
        });
      } else {
        const res = await api.createCandidate(fd);
        setConfirmation({
          message: res.message,
          candidateCode: res.candidateCode,
          candidateId: res.candidateId,
          submittedAt: res.submittedAt,
          isDraft,
        });
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409 && Array.isArray(err.data?.duplicates)) {
          setDuplicates(err.data.duplicates as DuplicateMatch[]);
          setFormError(
            'A matching candidate already exists in iResume. Review the duplicate match below or check "Confirm creating separate application" to proceed without overwriting.'
          );
        } else {
          setFormError(err.message);
          if (err.data?.errors && typeof err.data.errors === 'object') {
            setErrors(err.data.errors as Record<string, string>);
          }
        }
      } else {
        setFormError('Unable to submit application. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const publicHeader =
    mode === 'public' ? (
      <header className="sticky top-0 z-30 bg-white border-b border-zinc-200">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <div className="w-7 h-7 rounded-md bg-[#EA580C] text-white font-bold text-xs flex items-center justify-center tracking-tight">
              IN
            </div>
            <span className="font-semibold text-sm tracking-tight text-zinc-900">
              INGRAIN <span className="text-zinc-300 mx-1 font-normal">|</span> iResume
            </span>
          </div>
          {onOpenHrLogin && (
            <button
              type="button"
              onClick={onOpenHrLogin}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-zinc-800 bg-white border border-zinc-300 hover:border-[#EA580C] hover:text-[#EA580C] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              HR Login
            </button>
          )}
        </div>
      </header>
    ) : null;

  if (confirmation) {
    return (
      <div className={mode === 'public' ? 'min-h-screen bg-[#F7F7F8] flex flex-col' : ''}>
        {publicHeader}
        <div className={mode === 'public' ? 'flex-1 py-12 px-4' : ''}>
          <div className="max-w-2xl mx-auto bg-white border border-zinc-200 rounded-2xl p-8 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
            <div className="w-11 h-11 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center mb-5">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h1 className="text-2xl font-semibold text-zinc-900">
              {mode === 'public'
                ? 'Application Submitted Successfully'
                : confirmation.message}
            </h1>
            <p className="text-sm text-zinc-600 mt-2">
              {mode === 'public'
                ? 'Thank you for applying to INGRAIN Architects. Your application and documents have been received by our HR team.'
                : confirmation.isDraft
                ? 'Draft saved safely. You can finalize and upload remaining documents anytime from the Candidates directory.'
                : 'The candidate record and uploaded documents have been stored securely in INGRAIN iResume.'}
            </p>

            <div className="mt-6 py-4 px-5 bg-zinc-50 border border-zinc-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs text-zinc-500">
                  {mode === 'public' ? 'Application ID' : 'Generated Candidate ID'}
                </div>
                <div className="text-xl font-mono font-semibold text-zinc-900 mt-0.5">
                  {confirmation.candidateCode}
                </div>
              </div>
              <div className="text-left sm:text-right">
                <div className="text-xs text-zinc-500">Submitted Timestamp</div>
                <div className="text-xs font-mono text-zinc-700 mt-1">
                  {new Date(confirmation.submittedAt).toLocaleString('en-IN')}
                </div>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              {mode === 'hr' && confirmation.candidateId && onCandidateCreated && (
                <button
                  type="button"
                  onClick={() => onCandidateCreated(confirmation.candidateId!)}
                  className="px-4 py-2.5 bg-[#EA580C] hover:bg-[#C2410C] text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  Open Candidate Profile
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setConfirmation(null);
                  handleClear();
                }}
                className="px-4 py-2.5 bg-white border border-zinc-300 hover:bg-zinc-50 text-zinc-800 text-sm font-medium rounded-lg transition-colors cursor-pointer"
              >
                {mode === 'public' ? 'Submit Another Application' : 'Register Another Candidate'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={mode === 'public' ? 'min-h-screen bg-[#F7F7F8] flex flex-col' : ''}>
      {publicHeader}

      <div className={mode === 'public' ? 'flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-8' : 'max-w-4xl'}>
        <div className="mb-6">
          <h1 className="text-2xl font-semibold text-zinc-900 tracking-tight">
            {mode === 'public' ? 'INGRAIN | EMPLOYEE APPLICATION FORM' : 'New Candidate Registration'}
          </h1>
          <p className="text-sm text-zinc-500 mt-1">
            {mode === 'public'
              ? 'Apply directly for an open position at INGRAIN Architects. Please complete your details and attach your resume below.'
              : 'Register a candidate, upload their resume and portfolio, and trigger local Ollama AI analysis automatically.'}
          </p>
        </div>

        {formError && (
          <div
            role="alert"
            className="mb-6 rounded-xl bg-red-50 border border-red-200 px-4 py-3.5 text-sm text-red-800"
          >
            {formError}
          </div>
        )}

        {/* Duplicate Warning Banner (HR Mode Only) */}
        {mode === 'hr' && duplicates.length > 0 && (
          <div className="mb-6 rounded-xl bg-amber-50 border border-amber-300 p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="flex-1">
                <h2 className="text-sm font-semibold text-amber-950">
                  Possible Duplicate Candidate Detected ({duplicates.length})
                </h2>
                <p className="text-xs text-amber-800 mt-1">
                  Existing records match this mobile number, email, or name. iResume never silently
                  overwrites existing candidate records.
                </p>
                <div className="mt-3 space-y-2">
                  {duplicates.map((d) => (
                    <div
                      key={d.candidateId}
                      className="bg-white border border-amber-200 rounded-lg px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-zinc-900">{d.fullName}</span>{' '}
                        <span className="font-mono text-zinc-500">{d.candidateCode}</span> ·{' '}
                        <span className="text-zinc-700">{d.positionTitle}</span> ·{' '}
                        <span className="text-amber-800 font-medium">{d.reasons.join(', ')}</span>
                      </div>
                      {onOpenExistingCandidate && (
                        <button
                          type="button"
                          onClick={() => onOpenExistingCandidate(d.candidateId)}
                          className="text-[#EA580C] font-semibold hover:underline whitespace-nowrap cursor-pointer"
                        >
                          Open Existing Profile
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <label className="mt-3 flex items-center gap-2 text-xs font-medium text-amber-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowDuplicate}
                    onChange={(e) => setAllowDuplicate(e.target.checked)}
                    className="rounded border-amber-400 text-[#EA580C] focus:ring-[#EA580C]"
                  />
                  Confirm creating separate application record anyway (keep existing candidate intact)
                </label>
              </div>
            </div>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitForm(false);
          }}
          className="space-y-6"
          noValidate
        >
          {/* Honeypot spam protection field for public applicants (hidden from humans) */}
          {mode === 'public' && (
            <div className="sr-only" aria-hidden="true">
              <label htmlFor="cand-company-website">Company Website</label>
              <input
                id="cand-company-website"
                name="companyWebsite"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </div>
          )}

          {/* Section 1: Personal & Professional Details */}
          <section className="bg-white border border-zinc-200 rounded-xl p-6 space-y-5">
            <div className="border-b border-zinc-100 pb-3">
              <h2 className="text-base font-semibold text-zinc-900">
                {mode === 'public' ? 'Personal & Professional Details' : '1. Personal Information'}
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Fields marked with * are required for submission.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* 1. Candidate Full Name */}
              <div>
                <label htmlFor="cand-full-name" className="block text-sm font-medium text-zinc-800 mb-1">
                  {mode === 'public' ? 'Full Name *' : 'Candidate Full Name *'}
                </label>
                <input
                  id="cand-full-name"
                  type="text"
                  value={form.fullName}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  placeholder="e.g., Aarav Deshmukh"
                  className="w-full px-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                />
                {errors.fullName && <p className="text-xs text-red-600 mt-1">{errors.fullName}</p>}
              </div>

              {/* 2. Position Applied For (Searchable Dropdown + Option to Add New Position) */}
              <div ref={positionContainerRef} className="relative">
                <label htmlFor="cand-position-search" className="block text-sm font-medium text-zinc-800 mb-1">
                  Position Applied For *
                </label>
                <input
                  id="cand-position-search"
                  type="text"
                  role="combobox"
                  aria-expanded={positionDropdownOpen}
                  aria-autocomplete="list"
                  aria-controls="cand-position-listbox"
                  value={positionDropdownOpen ? positionSearch : selectedPosition?.title || ''}
                  onFocus={() => {
                    setPositionDropdownOpen(true);
                    setPositionSearch('');
                  }}
                  onChange={(e) => {
                    setPositionSearch(e.target.value);
                    setPositionDropdownOpen(true);
                  }}
                  placeholder={selectedPosition?.title || 'Search or select position...'}
                  className="w-full px-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                />
                {positionDropdownOpen && (
                  <div
                    id="cand-position-listbox"
                    role="listbox"
                    aria-label="Position Applied For options"
                    className="absolute z-20 mt-1 w-full bg-white border border-zinc-200 rounded-lg shadow-lg max-h-72 overflow-y-auto"
                  >
                    {filteredPositions.map((pos) => (
                      <button
                        key={pos.id}
                        type="button"
                        role="option"
                        aria-selected={form.positionId === pos.id}
                        onClick={() => {
                          setForm({ ...form, positionId: pos.id });
                          setPositionSearch('');
                          setPositionDropdownOpen(false);
                          setErrors((prev) => {
                            if (!prev.positionId) return prev;
                            const next = { ...prev };
                            delete next.positionId;
                            return next;
                          });
                        }}
                        className={`w-full text-left px-3.5 py-2 text-sm hover:bg-orange-50 flex items-center justify-between gap-3 cursor-pointer ${
                          form.positionId === pos.id ? 'bg-orange-50/70 font-semibold text-[#C2410C]' : 'text-zinc-800'
                        }`}
                      >
                        <span>{pos.title}</span>
                        <span className="text-xs text-zinc-400 shrink-0 text-right">{pos.department}</span>
                      </button>
                    ))}
                    {filteredPositions.length === 0 && (
                      <div className="px-3.5 py-2.5 text-xs text-zinc-500">No matching positions.</div>
                    )}
                    {mode === 'hr' && (
                      <div className="border-t border-zinc-100 p-2 bg-zinc-50">
                        {!addingPosition ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAddingPosition(true);
                              setNewPosTitle(positionSearch);
                            }}
                            className="w-full text-left px-2 py-1.5 text-xs font-semibold text-[#EA580C] hover:bg-orange-50 rounded inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" /> Add New Job Position
                          </button>
                        ) : (
                          <div className="space-y-2 p-1">
                            <input
                              type="text"
                              value={newPosTitle}
                              onChange={(e) => setNewPosTitle(e.target.value)}
                              placeholder="New position title"
                              className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded bg-white"
                            />
                            <input
                              type="text"
                              value={newPosDept}
                              onChange={(e) => setNewPosDept(e.target.value)}
                              placeholder="Department (e.g., Architecture)"
                              className="w-full px-2.5 py-1.5 text-xs border border-zinc-300 rounded bg-white"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={handleQuickAddPosition}
                                className="px-2.5 py-1 text-xs font-semibold bg-[#EA580C] text-white rounded cursor-pointer"
                              >
                                Create &amp; Select
                              </button>
                              <button
                                type="button"
                                onClick={() => setAddingPosition(false)}
                                className="px-2 py-1 text-xs text-zinc-600 hover:text-zinc-900 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {errors.positionId && <p className="text-xs text-red-600 mt-1">{errors.positionId}</p>}
              </div>

              {/* 3. Current Location (City, State, PIN Code) */}
              <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="cand-city" className="block text-sm font-medium text-zinc-800 mb-1">
                    Current City *
                  </label>
                  <input
                    id="cand-city"
                    type="text"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    placeholder="e.g., Mumbai"
                    className="w-full px-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                  />
                  {errors.city && <p className="text-xs text-red-600 mt-1">{errors.city}</p>}
                </div>
                <div>
                  <label htmlFor="cand-state" className="block text-sm font-medium text-zinc-800 mb-1">
                    State *
                  </label>
                  <input
                    id="cand-state"
                    type="text"
                    value={form.state}
                    onChange={(e) => setForm({ ...form, state: e.target.value })}
                    placeholder="e.g., Maharashtra"
                    className="w-full px-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                  />
                  {errors.state && <p className="text-xs text-red-600 mt-1">{errors.state}</p>}
                </div>
                <div>
                  <label htmlFor="cand-pin" className="block text-sm font-medium text-zinc-800 mb-1">
                    PIN Code
                  </label>
                  <input
                    id="cand-pin"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={form.pinCode}
                    onChange={(e) => setForm({ ...form, pinCode: e.target.value.replace(/\D/g, '') })}
                    placeholder="e.g., 400050"
                    className="w-full px-3.5 py-2 text-sm font-mono border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                  />
                  {errors.pinCode && <p className="text-xs text-red-600 mt-1">{errors.pinCode}</p>}
                </div>
              </div>

              {/* 4. Contact Number */}
              <div>
                <label htmlFor="cand-mobile" className="block text-sm font-medium text-zinc-800 mb-1">
                  Contact Number (Indian Mobile) *
                </label>
                <input
                  id="cand-mobile"
                  type="tel"
                  value={form.contactNumber}
                  onChange={(e) => setForm({ ...form, contactNumber: e.target.value })}
                  placeholder="+91 98201 12345"
                  className="w-full px-3.5 py-2 text-sm font-mono border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                />
                {errors.contactNumber && (
                  <p className="text-xs text-red-600 mt-1">{errors.contactNumber}</p>
                )}
              </div>

              {/* 5. Email Address */}
              <div>
                <label htmlFor="cand-email" className="block text-sm font-medium text-zinc-800 mb-1">
                  Email Address <span className="text-xs font-normal text-zinc-400">(Recommended)</span>
                </label>
                <input
                  id="cand-email"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="candidate@email.com"
                  className="w-full px-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                />
                {errors.email && <p className="text-xs text-red-600 mt-1">{errors.email}</p>}
              </div>

              {/* 6. Total Work Experience */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cand-exp-years" className="block text-sm font-medium text-zinc-800 mb-1">
                    Experience (Years)
                  </label>
                  <input
                    id="cand-exp-years"
                    type="number"
                    min={0}
                    max={60}
                    value={form.totalExperienceYears}
                    onChange={(e) => setForm({ ...form, totalExperienceYears: e.target.value })}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                  />
                  {errors.totalExperienceYears && (
                    <p className="text-xs text-red-600 mt-1">{errors.totalExperienceYears}</p>
                  )}
                </div>
                <div>
                  <label htmlFor="cand-exp-months" className="block text-sm font-medium text-zinc-800 mb-1">
                    Experience (Months)
                  </label>
                  <input
                    id="cand-exp-months"
                    type="number"
                    min={0}
                    max={11}
                    value={form.totalExperienceMonths}
                    onChange={(e) => setForm({ ...form, totalExperienceMonths: e.target.value })}
                    className="w-full px-3.5 py-2 text-sm font-mono border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                  />
                  {errors.totalExperienceMonths && (
                    <p className="text-xs text-red-600 mt-1">{errors.totalExperienceMonths}</p>
                  )}
                </div>
              </div>

              {/* 9. Notice Period */}
              <div>
                <label htmlFor="cand-notice" className="block text-sm font-medium text-zinc-800 mb-1">
                  Notice Period *
                </label>
                <select
                  id="cand-notice"
                  value={form.noticePeriod}
                  onChange={(e) => setForm({ ...form, noticePeriod: e.target.value })}
                  className="w-full px-3.5 py-2 text-sm border border-zinc-300 rounded-lg bg-white focus:border-[#EA580C] focus:outline-none"
                >
                  {NOTICE_PERIOD_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
                {form.noticePeriod === 'Other' && (
                  <input
                    type="text"
                    value={form.customNoticePeriod}
                    onChange={(e) => setForm({ ...form, customNoticePeriod: e.target.value })}
                    placeholder="Specify custom notice period (e.g., 20 Days negotiable)"
                    className="mt-2 w-full px-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                  />
                )}
                {errors.customNoticePeriod && (
                  <p className="text-xs text-red-600 mt-1">{errors.customNoticePeriod}</p>
                )}
              </div>

              {/* 7. Current Monthly Gross Salary */}
              <div>
                <label htmlFor="cand-current-sal" className="block text-sm font-medium text-zinc-800 mb-1">
                  Current Monthly Gross Salary (₹)
                </label>
                <input
                  id="cand-current-sal"
                  type="number"
                  min={0}
                  step={500}
                  value={form.currentMonthlySalaryInr}
                  onChange={(e) => setForm({ ...form, currentMonthlySalaryInr: e.target.value })}
                  placeholder="e.g., 65000"
                  className="w-full px-3.5 py-2 text-sm font-mono border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                />
                {errors.currentMonthlySalaryInr && (
                  <p className="text-xs text-red-600 mt-1">{errors.currentMonthlySalaryInr}</p>
                )}
              </div>

              {/* 8. Expected Monthly Gross Salary */}
              <div>
                <label htmlFor="cand-expected-sal" className="block text-sm font-medium text-zinc-800 mb-1">
                  Expected Monthly Gross Salary (₹)
                </label>
                <input
                  id="cand-expected-sal"
                  type="number"
                  min={0}
                  step={500}
                  value={form.expectedMonthlySalaryInr}
                  onChange={(e) => setForm({ ...form, expectedMonthlySalaryInr: e.target.value })}
                  placeholder="e.g., 85000"
                  className="w-full px-3.5 py-2 text-sm font-mono border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                />
                {errors.expectedMonthlySalaryInr && (
                  <p className="text-xs text-red-600 mt-1">{errors.expectedMonthlySalaryInr}</p>
                )}
              </div>

              {/* 10. Additional Notes */}
              <div className="md:col-span-2">
                <label htmlFor="cand-notes" className="block text-sm font-medium text-zinc-800 mb-1">
                  Additional Notes
                </label>
                <textarea
                  id="cand-notes"
                  rows={3}
                  value={form.additionalNotes}
                  onChange={(e) => setForm({ ...form, additionalNotes: e.target.value })}
                  placeholder="Key studio specialization, relocation notes, referral source, or availability remarks..."
                  className="w-full px-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Section 2: Document Submission */}
          <section className="bg-white border border-zinc-200 rounded-xl p-6 space-y-6">
            <div className="border-b border-zinc-100 pb-3">
              <h2 className="text-base font-semibold text-zinc-900">
                {mode === 'public' ? 'Document Submission' : '2. Document Uploads'}
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                {mode === 'public'
                  ? 'Upload your resume (PDF or DOCX, up to 15 MB) and optional portfolio files or link.'
                  : 'Files are stored securely outside public web directories and validated by file signature.'}
              </p>
            </div>

            {/* Resume Upload */}
            <div>
              <label className="block text-sm font-medium text-zinc-800 mb-2">
                Resume Upload (PDF or DOCX) *
              </label>
              <input
                ref={resumeInputRef}
                type="file"
                accept=".pdf,.docx"
                aria-label="Upload resume file"
                onChange={(e) => handleResumeSelect(e.target.files?.[0])}
                className="hidden"
              />

              {!resumeFile ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    handleResumeSelect(e.dataTransfer.files?.[0]);
                  }}
                  className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${
                    dragActive ? 'border-[#EA580C] bg-orange-50/40' : 'border-zinc-300 bg-zinc-50/50'
                  }`}
                >
                  <Upload className="w-7 h-7 text-zinc-400 mx-auto mb-2.5" />
                  <p className="text-sm font-medium text-zinc-800">
                    {mode === 'public'
                      ? 'Drag and drop your resume here'
                      : 'Drag and drop candidate resume here'}
                  </p>
                  <p className="text-xs text-zinc-500 mt-1">
                    PDF or DOCX only · Maximum 15 MB
                  </p>
                  <button
                    type="button"
                    onClick={() => resumeInputRef.current?.click()}
                    className="mt-4 px-4 py-2 text-xs font-semibold text-zinc-800 bg-white border border-zinc-300 hover:bg-zinc-50 rounded-lg transition-colors cursor-pointer"
                  >
                    Browse Files
                  </button>
                </div>
              ) : (
                <div className="border border-zinc-200 rounded-xl p-4 bg-zinc-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <FileText className="w-5 h-5 text-[#EA580C] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-zinc-900 truncate">
                        {resumeFile.name}
                      </div>
                      <div className="text-xs font-mono text-zinc-500">
                        {formatFileSize(resumeFile.size)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {resumePreviewUrl && resumeFile.name.toLowerCase().endsWith('.pdf') && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewModal({
                            url: resumePreviewUrl,
                            name: resumeFile.name,
                            mime: 'application/pdf',
                          })
                        }
                        className="px-2.5 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-300 rounded-md hover:bg-zinc-50 cursor-pointer"
                      >
                        Preview
                      </button>
                    )}
                    {resumePreviewUrl && (
                      <a
                        href={resumePreviewUrl}
                        download={resumeFile.name}
                        className="px-2.5 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-300 rounded-md hover:bg-zinc-50 inline-flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" /> Download
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => resumeInputRef.current?.click()}
                      className="px-2.5 py-1.5 text-xs font-medium text-[#EA580C] bg-white border border-orange-200 rounded-md hover:bg-orange-50 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Replace
                    </button>
                  </div>
                </div>
              )}
              {errors.resume && <p className="text-xs text-red-600 mt-1.5">{errors.resume}</p>}
            </div>

            {/* Portfolio Upload (Optional, Multiple) */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-sm font-medium text-zinc-800">
                  Portfolio Upload <span className="text-xs font-normal text-zinc-400">(Optional · PDF, DOCX, PPTX, JPG, PNG)</span>
                </label>
                <button
                  type="button"
                  onClick={() => portfolioInputRef.current?.click()}
                  className="text-xs font-semibold text-[#EA580C] hover:text-[#C2410C] cursor-pointer"
                >
                  + Add Portfolio File
                </button>
              </div>
              <input
                ref={portfolioInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.pptx,.jpg,.jpeg,.png"
                aria-label="Upload portfolio files"
                onChange={(e) => handlePortfolioAdd(e.target.files)}
                className="hidden"
              />
              {portfolioFiles.length === 0 ? (
                <div className="border border-zinc-200 rounded-lg p-4 text-xs text-zinc-500 flex items-center justify-between">
                  <span>Attach architectural work samples, render sheets, or drawing sets (up to 5 files).</span>
                  <button
                    type="button"
                    onClick={() => portfolioInputRef.current?.click()}
                    className="px-3 py-1.5 font-medium text-zinc-700 bg-white border border-zinc-300 rounded-md hover:bg-zinc-50 cursor-pointer shrink-0 ml-4"
                  >
                    Browse Portfolio
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {portfolioFiles.map((pf, idx) => (
                    <div
                      key={`${pf.file.name}-${idx}`}
                      className="border border-zinc-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-zinc-900 truncate">{pf.file.name}</div>
                        <div className="font-mono text-zinc-500">{formatFileSize(pf.file.size)}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {(pf.file.type.startsWith('image/') ||
                          pf.file.name.toLowerCase().endsWith('.pdf')) && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewModal({
                                url: pf.url,
                                name: pf.file.name,
                                mime: pf.file.type || 'application/pdf',
                              })
                            }
                            className="text-zinc-700 hover:text-zinc-900 font-medium cursor-pointer"
                          >
                            Preview
                          </button>
                        )}
                        <a href={pf.url} download={pf.file.name} className="text-zinc-700 hover:text-zinc-900">
                          Download
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            URL.revokeObjectURL(pf.url);
                            setPortfolioFiles((prev) => prev.filter((_, i) => i !== idx));
                          }}
                          aria-label={`Remove ${pf.file.name}`}
                          className="text-red-600 hover:text-red-800 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Portfolio Link */}
            <div>
              <label htmlFor="cand-portfolio-link" className="block text-sm font-medium text-zinc-800 mb-1">
                Portfolio Link <span className="text-xs font-normal text-zinc-400">(Behance, personal website, Google Drive, OneDrive)</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="cand-portfolio-link"
                  type="url"
                  value={form.portfolioLink}
                  onChange={(e) => setForm({ ...form, portfolioLink: e.target.value })}
                  placeholder="https://www.behance.net/your-portfolio"
                  className="flex-1 px-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
                />
                {form.portfolioLink.trim().startsWith('http') && (
                  <a
                    href={form.portfolioLink.trim()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 text-xs font-semibold text-zinc-800 bg-white border border-zinc-300 hover:bg-zinc-50 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    Open Portfolio <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>
              {errors.portfolioLink && (
                <p className="text-xs text-red-600 mt-1">{errors.portfolioLink}</p>
              )}
            </div>
          </section>

          {/* Privacy Notice & Recruitment Consent */}
          <section className="bg-white border border-zinc-200 rounded-xl p-6">
            <h2 className="text-sm font-semibold text-zinc-900">
              {mode === 'public' ? 'Applicant Privacy & Consent' : 'Privacy Notice & Recruitment Consent'}
            </h2>
            <p className="text-xs text-zinc-600 leading-relaxed mt-1.5">
              {mode === 'public'
                ? 'INGRAIN Architects collects your contact details, compensation expectations, resume, and portfolio strictly for internal recruitment evaluation. Your information is stored securely and reviewed only by authorized INGRAIN HR personnel.'
                : "INGRAIN Architects collects candidate contact details, compensation expectations, resumes, and portfolios strictly for internal recruitment evaluation. Uploaded resumes are processed on INGRAIN's local on-premise Ollama AI server solely to assist HR staff with structured summarization and interview preparation; no candidate data is sent to external cloud AI providers, and all hiring decisions are made by authorized human HR personnel."}
            </p>
            <label className="mt-4 flex items-start gap-2.5 text-sm text-zinc-800 cursor-pointer">
              <input
                id="cand-consent"
                type="checkbox"
                checked={form.consentGiven}
                onChange={(e) => setForm({ ...form, consentGiven: e.target.checked })}
                className="mt-1 rounded border-zinc-400 text-[#EA580C] focus:ring-[#EA580C]"
              />
              <span>
                {mode === 'public'
                  ? 'I confirm that the details provided are accurate and I consent to INGRAIN Architects storing and reviewing my application data and documents for recruitment purposes. *'
                  : 'I confirm that the candidate has been informed and consents to INGRAIN Architects storing and reviewing their application data and performing local AI-assisted resume analysis for recruitment purposes. *'}
              </span>
            </label>
            {errors.consentGiven && (
              <p className="text-xs text-red-600 mt-2">{errors.consentGiven}</p>
            )}
          </section>

          {/* Form Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={handleClear}
              className="px-4 py-2.5 text-sm font-medium text-zinc-700 bg-white border border-zinc-300 hover:bg-zinc-50 rounded-lg transition-colors cursor-pointer"
            >
              Clear Form
            </button>
            <div className="flex items-center gap-3">
              {mode === 'hr' && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitForm(true)}
                  className="px-4 py-2.5 text-sm font-medium text-zinc-800 bg-white border border-zinc-300 hover:bg-zinc-50 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
                >
                  Save Draft
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="px-6 py-2.5 text-sm font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                {submitting
                  ? mode === 'public'
                    ? 'Submitting Application...'
                    : 'Saving Candidate...'
                  : mode === 'public'
                  ? 'Submit Application'
                  : 'Save Candidate'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Local File Preview Modal */}
      {previewModal && (
        <div
          className="fixed inset-0 z-50 bg-zinc-900/60 flex items-center justify-center p-4"
          onClick={() => setPreviewModal(null)}
        >
          <div
            className="bg-white rounded-2xl w-full max-w-4xl h-[82vh] flex flex-col overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center justify-between">
              <span className="text-sm font-semibold text-zinc-900 truncate">{previewModal.name}</span>
              <button
                type="button"
                onClick={() => setPreviewModal(null)}
                className="text-xs font-semibold text-zinc-600 hover:text-zinc-900 cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="flex-1 bg-zinc-100 overflow-auto flex items-center justify-center p-4">
              {previewModal.mime.startsWith('image/') ? (
                <img
                  src={previewModal.url}
                  alt={previewModal.name}
                  className="max-h-full max-w-full object-contain rounded"
                />
              ) : (
                <iframe
                  src={previewModal.url}
                  title={previewModal.name}
                  className="w-full h-full bg-white rounded border border-zinc-200"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
