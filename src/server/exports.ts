import ExcelJS from 'exceljs';
import type { ReportType } from '../shared/types';
import {
  displayNoticePeriod,
  escapeCsvCell,
  formatExperience,
  formatInr,
  getExperienceBucket,
} from '../shared/validation';

export interface ExportCandidateRow {
  candidateCode: string;
  fullName: string;
  positionTitle: string;
  department: string;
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
  customNoticePeriod: string | null;
  status: string;
  source: string;
  submittedAt: string;
  createdByName: string;
}

export interface ReportTableData {
  title: string;
  columns: { key: string; header: string; width?: number }[];
  rows: Record<string, string | number>[];
}

export function buildReportTable(
  reportType: ReportType,
  candidates: ExportCandidateRow[]
): ReportTableData {
  const formatCandidateRow = (c: ExportCandidateRow) => ({
    candidateCode: c.candidateCode,
    fullName: c.fullName,
    positionTitle: c.positionTitle,
    department: c.department,
    location: [c.city, c.state, c.pinCode].filter(Boolean).join(', '),
    contactNumber: c.contactNumber,
    email: c.email || '—',
    experience: formatExperience(c.totalExperienceYears, c.totalExperienceMonths),
    currentSalary: formatInr(c.currentMonthlySalaryInr),
    expectedSalary: formatInr(c.expectedMonthlySalaryInr),
    noticePeriod: displayNoticePeriod(c.noticePeriod, c.customNoticePeriod),
    status: c.status,
    submittedAt: c.submittedAt.slice(0, 10),
  });

  const standardColumns = [
    { key: 'candidateCode', header: 'Candidate ID', width: 18 },
    { key: 'fullName', header: 'Candidate Name', width: 24 },
    { key: 'positionTitle', header: 'Applied Position', width: 24 },
    { key: 'department', header: 'Department', width: 18 },
    { key: 'location', header: 'Location', width: 24 },
    { key: 'contactNumber', header: 'Contact Number', width: 16 },
    { key: 'email', header: 'Email', width: 26 },
    { key: 'experience', header: 'Experience', width: 14 },
    { key: 'currentSalary', header: 'Current Salary (INR)', width: 18 },
    { key: 'expectedSalary', header: 'Expected Salary (INR)', width: 18 },
    { key: 'noticePeriod', header: 'Notice Period', width: 16 },
    { key: 'status', header: 'Status', width: 18 },
    { key: 'submittedAt', header: 'Submitted Date', width: 14 },
  ];

  switch (reportType) {
    case 'shortlisted':
      return {
        title: 'Shortlisted Candidates Report',
        columns: standardColumns,
        rows: candidates
          .filter((c) => c.status === 'Shortlisted')
          .map(formatCandidateRow),
      };
    case 'interview_scheduled':
      return {
        title: 'Interview Scheduled Candidates Report',
        columns: standardColumns,
        rows: candidates
          .filter((c) => c.status === 'Interview Scheduled')
          .map(formatCandidateRow),
      };
    case 'selected':
      return {
        title: 'Selected Candidates Report',
        columns: standardColumns,
        rows: candidates
          .filter((c) => c.status === 'Selected')
          .map(formatCandidateRow),
      };
    case 'hired':
      return {
        title: 'Hired Candidates Report',
        columns: standardColumns,
        rows: candidates.filter((c) => c.status === 'Hired').map(formatCandidateRow),
      };
    case 'position_wise': {
      const map = new Map<
        string,
        {
          positionTitle: string;
          department: string;
          total: number;
          shortlisted: number;
          interviewScheduled: number;
          selected: number;
          hired: number;
        }
      >();
      for (const c of candidates) {
        const cur = map.get(c.positionTitle) || {
          positionTitle: c.positionTitle,
          department: c.department,
          total: 0,
          shortlisted: 0,
          interviewScheduled: 0,
          selected: 0,
          hired: 0,
        };
        cur.total += 1;
        if (c.status === 'Shortlisted') cur.shortlisted += 1;
        if (c.status === 'Interview Scheduled') cur.interviewScheduled += 1;
        if (c.status === 'Selected') cur.selected += 1;
        if (c.status === 'Hired') cur.hired += 1;
        map.set(c.positionTitle, cur);
      }
      return {
        title: 'Position-wise Candidates Summary',
        columns: [
          { key: 'positionTitle', header: 'Job Position', width: 28 },
          { key: 'department', header: 'Department', width: 20 },
          { key: 'total', header: 'Total Applicants', width: 16 },
          { key: 'shortlisted', header: 'Shortlisted', width: 14 },
          { key: 'interviewScheduled', header: 'Interviews', width: 14 },
          { key: 'selected', header: 'Selected', width: 14 },
          { key: 'hired', header: 'Hired', width: 14 },
        ],
        rows: Array.from(map.values()).sort((a, b) => b.total - a.total),
      };
    }
    case 'monthly_applications': {
      const map = new Map<
        string,
        { month: string; total: number; shortlisted: number; hired: number; rejected: number }
      >();
      for (const c of candidates) {
        const month = c.submittedAt.slice(0, 7);
        const cur = map.get(month) || {
          month,
          total: 0,
          shortlisted: 0,
          hired: 0,
          rejected: 0,
        };
        cur.total += 1;
        if (c.status === 'Shortlisted') cur.shortlisted += 1;
        if (c.status === 'Hired') cur.hired += 1;
        if (c.status === 'Rejected') cur.rejected += 1;
        map.set(month, cur);
      }
      return {
        title: 'Monthly Applications Report',
        columns: [
          { key: 'month', header: 'Month (YYYY-MM)', width: 18 },
          { key: 'total', header: 'Total Applications', width: 18 },
          { key: 'shortlisted', header: 'Shortlisted', width: 16 },
          { key: 'hired', header: 'Hired', width: 14 },
          { key: 'rejected', header: 'Rejected', width: 14 },
        ],
        rows: Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month)),
      };
    }
    case 'salary_expectations':
      return {
        title: 'Candidate Salary Expectations Report',
        columns: [
          { key: 'candidateCode', header: 'Candidate ID', width: 18 },
          { key: 'fullName', header: 'Candidate Name', width: 24 },
          { key: 'positionTitle', header: 'Applied Position', width: 24 },
          { key: 'experience', header: 'Experience', width: 14 },
          { key: 'currentSalary', header: 'Current Monthly Gross (INR)', width: 24 },
          { key: 'expectedSalary', header: 'Expected Monthly Gross (INR)', width: 24 },
          { key: 'hikePercent', header: 'Expected Hike %', width: 16 },
          { key: 'noticePeriod', header: 'Notice Period', width: 16 },
          { key: 'status', header: 'Status', width: 18 },
        ],
        rows: candidates.map((c) => {
          const hike =
            c.currentMonthlySalaryInr &&
            c.expectedMonthlySalaryInr &&
            c.currentMonthlySalaryInr > 0
              ? `${Math.round(((c.expectedMonthlySalaryInr - c.currentMonthlySalaryInr) / c.currentMonthlySalaryInr) * 100)}%`
              : '—';
          return {
            candidateCode: c.candidateCode,
            fullName: c.fullName,
            positionTitle: c.positionTitle,
            experience: formatExperience(c.totalExperienceYears, c.totalExperienceMonths),
            currentSalary: formatInr(c.currentMonthlySalaryInr),
            expectedSalary: formatInr(c.expectedMonthlySalaryInr),
            hikePercent: hike,
            noticePeriod: displayNoticePeriod(c.noticePeriod, c.customNoticePeriod),
            status: c.status,
          };
        }),
      };
    case 'experience_summary': {
      const buckets = ['0–1 yr', '1–3 yrs', '3–5 yrs', '5–8 yrs', '8+ yrs'];
      const map = new Map<
        string,
        { range: string; count: number; avgExpectedInr: number; sumExpected: number; withSalary: number }
      >();
      buckets.forEach((range) =>
        map.set(range, { range, count: 0, avgExpectedInr: 0, sumExpected: 0, withSalary: 0 })
      );
      for (const c of candidates) {
        const range = getExperienceBucket(c.totalExperienceYears, c.totalExperienceMonths);
        const cur = map.get(range)!;
        cur.count += 1;
        if (c.expectedMonthlySalaryInr && c.expectedMonthlySalaryInr > 0) {
          cur.sumExpected += c.expectedMonthlySalaryInr;
          cur.withSalary += 1;
        }
      }
      return {
        title: 'Candidate Experience Summary Report',
        columns: [
          { key: 'range', header: 'Experience Range', width: 20 },
          { key: 'count', header: 'Candidate Count', width: 18 },
          { key: 'avgExpected', header: 'Avg Expected Monthly Salary (INR)', width: 30 },
        ],
        rows: buckets.map((range) => {
          const cur = map.get(range)!;
          return {
            range,
            count: cur.count,
            avgExpected:
              cur.withSalary > 0 ? formatInr(cur.sumExpected / cur.withSalary) : '—',
          };
        }),
      };
    }
    case 'all_candidates':
    default:
      return {
        title: 'All Candidates Report',
        columns: standardColumns,
        rows: candidates.map(formatCandidateRow),
      };
  }
}

export function generateCsv(report: ReportTableData): string {
  const headerLine = report.columns.map((c) => escapeCsvCell(c.header)).join(',');
  const dataLines = report.rows.map((row) =>
    report.columns.map((c) => escapeCsvCell(row[c.key])).join(',')
  );
  // Prefix UTF-8 BOM so Microsoft Excel on Windows displays ₹ correctly
  return `\uFEFF${[headerLine, ...dataLines].join('\r\n')}\r\n`;
}

export async function generateExcelBuffer(report: ReportTableData): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'INGRAIN Architects — iResume';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(report.title.slice(0, 31));
  sheet.columns = report.columns.map((col) => ({
    header: col.header,
    key: col.key,
    width: col.width || 20,
  }));

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF18181B' },
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
  headerRow.height = 24;

  for (const row of report.rows) {
    sheet.addRow(row);
  }

  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
