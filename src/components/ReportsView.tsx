import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import { api } from '../lib/api';
import type { JobPosition, ReportType } from '../shared/types';

const REPORT_CATALOG: { id: ReportType; label: string; description: string }[] = [
  {
    id: 'all_candidates',
    label: 'All Candidates',
    description: 'Complete master export of all active candidate applications.',
  },
  {
    id: 'position_wise',
    label: 'Position-wise Candidates',
    description: 'Pipeline totals grouped by INGRAIN job position and department.',
  },
  {
    id: 'monthly_applications',
    label: 'Monthly Applications',
    description: 'Month-by-month application volume, shortlists, hires, and rejections.',
  },
  {
    id: 'shortlisted',
    label: 'Shortlisted Candidates',
    description: 'Candidates currently shortlisted for technical or studio interviews.',
  },
  {
    id: 'interview_scheduled',
    label: 'Interview Scheduled',
    description: 'Candidates currently in the scheduled interview stage.',
  },
  {
    id: 'selected',
    label: 'Selected Candidates',
    description: 'Candidates selected by studio leadership pending offer closure.',
  },
  {
    id: 'hired',
    label: 'Hired Candidates',
    description: 'Confirmed hires across INGRAIN Architects.',
  },
  {
    id: 'salary_expectations',
    label: 'Candidate Salary Expectations',
    description: 'Current vs. expected monthly gross salary (INR) and expected hike %.',
  },
  {
    id: 'experience_summary',
    label: 'Candidate Experience Summary',
    description: 'Candidate count and average expected salary grouped by experience tier.',
  },
];

export function ReportsView() {
  const [selectedType, setSelectedType] = useState<ReportType>('all_candidates');
  const [positionId, setPositionId] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [positions, setPositions] = useState<JobPosition[]>([]);

  const [report, setReport] = useState<{
    title: string;
    columns: { key: string; header: string }[];
    rows: Record<string, string | number>[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getPositions()
      .then((res) => setPositions(res.positions))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .getReportPreview(selectedType, { positionId, dateFrom, dateTo })
      .then((res) => {
        if (active) setReport(res.report);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load report preview.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedType, positionId, dateFrom, dateTo]);

  const filterParams = { positionId, dateFrom, dateTo };

  const handleExport = async (format: 'csv' | 'xlsx') => {
    setError(null);
    try {
      await api.downloadFile(
        api.reportExportUrl(selectedType, format, filterParams),
        `INGRAIN_${selectedType}.${format}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report export failed.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900">HR Reports &amp; Exports</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Generate filtered Excel (.xlsx) and formula-safe CSV downloads for management reviews.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-800 bg-white border border-zinc-300 hover:bg-zinc-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Download CSV
          </button>
          <button
            type="button"
            onClick={() => void handleExport('xlsx')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] rounded-lg whitespace-nowrap cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Download Excel (.xlsx)
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Report Selector List */}
        <div className="lg:col-span-4 bg-white border border-zinc-200 rounded-xl divide-y divide-zinc-100 overflow-hidden">
          {REPORT_CATALOG.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedType(item.id)}
              className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                selectedType === item.id ? 'bg-orange-50/60' : 'hover:bg-zinc-50'
              }`}
            >
              <div
                className={`text-sm font-semibold ${
                  selectedType === item.id ? 'text-[#C2410C]' : 'text-zinc-900'
                }`}
              >
                {item.label}
              </div>
              <div className="text-xs text-zinc-500 mt-0.5">{item.description}</div>
            </button>
          ))}
        </div>

        {/* Report Preview & Filters */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white border border-zinc-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">Filter by Position</label>
              <select
                value={positionId}
                onChange={(e) => setPositionId(e.target.value)}
                className="w-full px-3 py-1.5 text-sm border border-zinc-300 rounded-lg bg-white"
              >
                <option value="">All Positions</option>
                {positions.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">From Date</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-zinc-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">To Date</label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-full px-3 py-1.5 text-sm font-mono border border-zinc-300 rounded-lg"
              />
            </div>
          </div>

          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-900">
                {report?.title || 'Report Preview'}
              </h2>
              <span className="text-xs font-mono tabular-nums text-zinc-500">
                {report ? `${report.rows.length} row${report.rows.length === 1 ? '' : 's'}` : ''}
              </span>
            </div>

            <div className="overflow-x-auto">
              {loading || !report ? (
                <div className="p-8 text-center text-sm text-zinc-500">Generating report preview...</div>
              ) : report.rows.length === 0 ? (
                <div className="p-10 text-center text-sm text-zinc-500">
                  No records match this report and date range.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-zinc-50 border-b border-zinc-200 text-zinc-600 font-semibold">
                      {report.columns.map((col) => (
                        <th key={col.key} className="py-2.5 px-3.5 whitespace-nowrap">
                          {col.header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {report.rows.slice(0, 50).map((row, idx) => (
                      <tr key={idx} className="hover:bg-zinc-50">
                        {report.columns.map((col) => (
                          <td
                            key={col.key}
                            className="py-2.5 px-3.5 text-zinc-800 whitespace-nowrap font-mono tabular-nums"
                          >
                            {row[col.key]}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
