import {
  APPLICATION_STATUSES,
  NOTICE_PERIOD_OPTIONS,
  type ApplicationStatus,
  type DuplicateMatch,
} from './types';

/**
 * Normalizes an Indian mobile number to its 10-digit form (e.g. "+91 98201-12345" -> "9820112345").
 * Returns null if the number is not a valid 10-digit Indian mobile number (starting with 6-9).
 */
export function normalizeIndianMobile(input: string): string | null {
  if (!input) return null;
  const digits = input.replace(/\D/g, '');
  let normalized = digits;
  if (digits.length === 12 && digits.startsWith('91')) {
    normalized = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    normalized = digits.slice(1);
  }
  if (!/^[6-9]\d{9}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

export function formatIndianMobile(input: string): string {
  const norm = normalizeIndianMobile(input);
  if (!norm) return input;
  return `+91 ${norm.slice(0, 5)} ${norm.slice(5)}`;
}

export function validatePinCode(pin: string): boolean {
  if (!pin || !pin.trim()) return true;
  return /^[1-9]\d{5}$/.test(pin.trim());
}

export function validateEmail(email: string): boolean {
  if (!email || !email.trim()) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function validatePortfolioUrl(url: string): boolean {
  if (!url || !url.trim()) return true;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isValidApplicationStatus(status: string): status is ApplicationStatus {
  return (APPLICATION_STATUSES as readonly string[]).includes(status);
}

export function isValidNoticePeriod(value: string): boolean {
  return (NOTICE_PERIOD_OPTIONS as readonly string[]).includes(value);
}

/**
 * Formats an integer amount in Indian numbering format (e.g. 125000 -> "₹1,25,000").
 */
export function formatInr(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) {
    return '—';
  }
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function formatExperience(years: number, months: number): string {
  const y = Math.max(0, Math.floor(years || 0));
  const m = Math.max(0, Math.min(11, Math.floor(months || 0)));
  if (y === 0 && m === 0) return 'Fresher';
  const parts: string[] = [];
  if (y > 0) parts.push(`${y} yr${y === 1 ? '' : 's'}`);
  if (m > 0) parts.push(`${m} mo${m === 1 ? '' : 's'}`);
  return parts.join(' ');
}

export function getExperienceBucket(years: number, months: number): string {
  const totalYears = (years || 0) + (months || 0) / 12;
  if (totalYears < 1) return '0–1 yr';
  if (totalYears < 3) return '1–3 yrs';
  if (totalYears < 5) return '3–5 yrs';
  if (totalYears < 8) return '5–8 yrs';
  return '8+ yrs';
}

export function formatCandidateCode(year: number, sequenceNumber: number): string {
  return `ING-HR-${year}-${String(sequenceNumber).padStart(4, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function displayNoticePeriod(noticePeriod: string, customNoticePeriod?: string | null): string {
  if (noticePeriod === 'Other' && customNoticePeriod?.trim()) {
    return customNoticePeriod.trim();
  }
  return noticePeriod || '—';
}

/**
 * Validates file magic bytes against expected extension so renamed executables or disguised files are rejected.
 */
export function validateFileMagicBytes(
  buffer: Buffer | Uint8Array,
  extension: string
): { valid: boolean; reason?: string } {
  const ext = extension.toLowerCase().replace(/^\./, '');
  if (!buffer || buffer.length < 4) {
    return { valid: false, reason: 'File is empty or truncated.' };
  }

  if (ext === 'pdf') {
    const header = Buffer.from(buffer.subarray(0, 5)).toString('ascii');
    if (header !== '%PDF-') {
      return { valid: false, reason: 'Invalid PDF file signature.' };
    }
    return { valid: true };
  }

  if (ext === 'docx' || ext === 'pptx') {
    // Office Open XML files are ZIP archives starting with PK\x03\x04
    if (buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05)) {
      return { valid: true };
    }
    return { valid: false, reason: `Invalid ${ext.toUpperCase()} archive signature.` };
  }

  if (ext === 'jpg' || ext === 'jpeg') {
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return { valid: true };
    }
    return { valid: false, reason: 'Invalid JPEG image signature.' };
  }

  if (ext === 'png') {
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    ) {
      return { valid: true };
    }
    return { valid: false, reason: 'Invalid PNG image signature.' };
  }

  return { valid: false, reason: `Unsupported file type: .${ext}` };
}

/**
 * Detects potential duplicate candidates by comparing normalized mobile number, email, and name+city.
 */
export interface CandidateIdentityRecord {
  candidateId: number;
  candidateCode: string;
  fullName: string;
  normalizedMobile: string | null;
  contactNumber: string;
  email: string;
  city: string;
  positionTitle: string;
  status: ApplicationStatus;
}

export function findDuplicateMatches(
  input: { fullName?: string; contactNumber?: string; email?: string; city?: string },
  existing: CandidateIdentityRecord[]
): DuplicateMatch[] {
  const inputMobile = normalizeIndianMobile(input.contactNumber || '');
  const inputEmail = (input.email || '').trim().toLowerCase();
  const inputName = (input.fullName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const inputCity = (input.city || '').trim().toLowerCase();

  const matches: DuplicateMatch[] = [];

  for (const row of existing) {
    const reasons: string[] = [];

    if (inputMobile && row.normalizedMobile && inputMobile === row.normalizedMobile) {
      reasons.push('Exact mobile number match');
    }

    if (inputEmail && row.email && inputEmail === row.email.trim().toLowerCase()) {
      reasons.push('Exact email address match');
    }

    const rowName = row.fullName.trim().toLowerCase().replace(/\s+/g, ' ');
    const rowCity = (row.city || '').trim().toLowerCase();
    if (inputName && inputName.length >= 4 && rowName === inputName) {
      if (inputCity && rowCity && inputCity === rowCity) {
        reasons.push('Same full name and city');
      } else if (reasons.length === 0) {
        reasons.push('Identical candidate name');
      }
    }

    if (reasons.length > 0) {
      matches.push({
        candidateId: row.candidateId,
        candidateCode: row.candidateCode,
        fullName: row.fullName,
        contactNumber: row.contactNumber,
        email: row.email,
        positionTitle: row.positionTitle,
        status: row.status,
        reasons,
      });
    }
  }

  return matches;
}

/**
 * Neutralizes CSV formula injection (cells beginning with =, +, -, @, tab, CR) and quotes safely.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface CandidateFormPayload {
  fullName: string;
  positionId: number;
  city: string;
  state: string;
  pinCode: string;
  contactNumber: string;
  email: string;
  totalExperienceYears: number;
  totalExperienceMonths: number;
  currentMonthlySalaryInr: number | null;
  expectedMonthlySalaryInr: number | null;
  noticePeriod: string;
  customNoticePeriod: string;
  portfolioLink: string;
  additionalNotes: string;
  consentGiven: boolean;
  isDraft?: boolean;
}

export function validateCandidatePayload(
  payload: Partial<CandidateFormPayload>
): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const isDraft = Boolean(payload.isDraft);

  if (!payload.fullName || !payload.fullName.trim() || payload.fullName.trim().length < 2) {
    errors.fullName = 'Candidate full name is required (at least 2 characters).';
  }

  if (!isDraft) {
    if (!payload.positionId || Number(payload.positionId) <= 0) {
      errors.positionId = 'Please select the position applied for.';
    }
    if (!payload.city || !payload.city.trim()) {
      errors.city = 'Current city is required.';
    }
    if (!payload.state || !payload.state.trim()) {
      errors.state = 'Current state is required.';
    }
    const normMobile = normalizeIndianMobile(payload.contactNumber || '');
    if (!normMobile) {
      errors.contactNumber = 'Enter a valid 10-digit Indian mobile number (starting with 6–9).';
    }
    if (!payload.noticePeriod || !isValidNoticePeriod(payload.noticePeriod)) {
      errors.noticePeriod = 'Select a valid notice period.';
    }
    if (payload.noticePeriod === 'Other' && !payload.customNoticePeriod?.trim()) {
      errors.customNoticePeriod = 'Specify the custom notice period.';
    }
    if (!payload.consentGiven) {
      errors.consentGiven = 'Candidate privacy and AI-assisted recruitment consent is required.';
    }
  } else if (payload.contactNumber && payload.contactNumber.trim()) {
    if (!normalizeIndianMobile(payload.contactNumber)) {
      errors.contactNumber = 'Enter a valid 10-digit Indian mobile number.';
    }
  }

  if (payload.pinCode && !validatePinCode(payload.pinCode)) {
    errors.pinCode = 'Enter a valid 6-digit Indian PIN code.';
  }

  if (payload.email && !validateEmail(payload.email)) {
    errors.email = 'Enter a valid email address.';
  }

  if (payload.portfolioLink && !validatePortfolioUrl(payload.portfolioLink)) {
    errors.portfolioLink = 'Enter a valid HTTP/HTTPS portfolio URL.';
  }

  const years = Number(payload.totalExperienceYears ?? 0);
  const months = Number(payload.totalExperienceMonths ?? 0);
  if (Number.isNaN(years) || years < 0 || years > 60) {
    errors.totalExperienceYears = 'Experience years must be between 0 and 60.';
  }
  if (Number.isNaN(months) || months < 0 || months > 11) {
    errors.totalExperienceMonths = 'Experience months must be between 0 and 11.';
  }

  if (
    payload.currentMonthlySalaryInr !== null &&
    payload.currentMonthlySalaryInr !== undefined &&
    (Number.isNaN(Number(payload.currentMonthlySalaryInr)) ||
      Number(payload.currentMonthlySalaryInr) < 0)
  ) {
    errors.currentMonthlySalaryInr = 'Current monthly salary must be a positive INR figure.';
  }

  if (
    payload.expectedMonthlySalaryInr !== null &&
    payload.expectedMonthlySalaryInr !== undefined &&
    (Number.isNaN(Number(payload.expectedMonthlySalaryInr)) ||
      Number(payload.expectedMonthlySalaryInr) < 0)
  ) {
    errors.expectedMonthlySalaryInr = 'Expected monthly salary must be a positive INR figure.';
  }

  return { valid: Object.keys(errors).length === 0, errors };
}
