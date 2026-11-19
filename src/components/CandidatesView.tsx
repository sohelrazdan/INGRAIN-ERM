import React, { useEffect, useState } from 'react';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Filter,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  APPLICATION_STATUSES,
  NOTICE_PERIOD_OPTIONS,
  type CandidateListItem,
  type JobPosition,
} from '../shared/types';
import { displayNoticePeriod, formatExperience, formatInr } from '../shared/validation';
import { statusTextColor } from './DashboardView';

export interface CandidateFilterState {
  search: string;
  positionId: string;
  location: string;
  status: string;
  noticePeriod: string;
  minExp: string;
  maxExp: string;
  minSalary: string;
  maxSalary: string;
  dateFrom: string;
  dateTo: string;
  period: string;
  includeDrafts: boolean;
}

export const DEFAULT_CANDIDATE_FILTERS: CandidateFilterState = {
  search: '',
  positionId: '',
  location: '',
  status: 'All',
  noticePeriod: 'All',
  minExp: '',
  maxExp: '',
  minSalary: '',
  maxSalary: '',
  dateFrom: '',
  dateTo: '',
  period: '',
  includeDrafts: false,
};

interface CandidatesViewProps {
  initialFilters?: Partial<CandidateFilterState>;
  onSelectCandidate: (candidateId: number) => void;
  onAddCandidate: () => void;
}

export function CandidatesView({
  initialFilters,
  onSelectCandidate,
  onAddCandidate,
}: CandidatesViewProps) {
  const [filters, setFilters] = useState<CandidateFilterState>({
    ...DEFAULT_CANDIDATE_FILTERS,
    ...(initialFilters || {}),
  });
  const [positions, setPositions] = useState<JobPosition[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(
    Boolean(
      initialFilters?.location ||
        initialFilters?.minExp ||
        initialFilters?.dateFrom ||
        initialFilters?.period
    )
  );
  const [sortBy, setSortBy] = useState('submittedAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<CandidateListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFilters({ ...DEFAULT_CANDIDATE_FILTERS, ...(initialFilters || {}) });
    setPage(1);
  }, [initialFilters]);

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
      .getCandidates({
        ...filters,
        page,
        pageSize: 12,
        sortBy,
        sortDir,
      })
      .then((res) => {
        if (!active) return;
        setItems(res.items);
        setTotal(res.pagination.total);
        setTotalPages(res.pagination.totalPages);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load candidates.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters, page, sortBy, sortDir]);

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
    setPage(1);
  };

  const resetFilters = () => {
    setFilters(DEFAULT_CANDIDATE_FILTERS);
    setPage(1);
  };

  const exportParams = {
    search: filters.search,
    positionId: filters.positionId,
    location: filters.location,
    status: filters.status === 'All' ? '' : filters.status,
    noticePeriod: filters.noticePeriod === 'All' ? '' : filters.noticePeriod,
    minExp: filters.minExp,
    maxExp: filters.maxExp,
    minSalary: filters.minSalary,
    maxSalary: filters.maxSalary,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    period: filters.period,
  };

  const activeFilterCount = [
    filters.positionId,
    filters.location,
    filters.status !== 'All' ? filters.status : '',
    filters.noticePeriod !== 'All' ? filters.noticePeriod : '',
    filters.minExp,
    filters.maxExp,
    filters.minSalary,
    filters.maxSalary,
    filters.dateFrom,
    filters.dateTo,
    filters.period,
    filters.includeDrafts ? 'drafts' : '',
  ].filter(Boolean).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900">Candidates</h1>
          <p className="text-sm text-zinc-500 mt-1">
            {total} candidate{total === 1 ? '' : 's'} matching current criteria. Click anywhere on a row to open the full profile.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() =>
              void api
                .downloadFile(
                  api.reportExportUrl('all_candidates', 'xlsx', exportParams),
                  'INGRAIN_candidates.xlsx'
                )
                .catch((err) => setError(err instanceof Error ? err.message : 'Excel export failed.'))
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Excel
          </button>
          <button
            type="button"
            onClick={() =>
              void api
                .downloadFile(
                  api.reportExportUrl('all_candidates', 'csv', exportParams),
                  'INGRAIN_candidates.csv'
                )
                .catch((err) => setError(err instanceof Error ? err.message : 'CSV export failed.'))
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={onAddCandidate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Candidate
          </button>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="bg-white border border-zinc-200 rounded-xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={filters.search}
              onChange={(e) => {
                setFilters({ ...filters, search: e.target.value });
                setPage(1);
              }}
              placeholder="Search by candidate name, ID (ING-HR-...), email, phone, city, or position..."
              aria-label="Global candidate search"
              className="w-full pl-10 pr-3.5 py-2 text-sm border border-zinc-300 rounded-lg focus:border-[#EA580C] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filter by job position"
              value={filters.positionId}
              onChange={(e) => {
                setFilters({ ...filters, positionId: e.target.value });
                setPage(1);
              }}
              className="px-3 py-2 text-sm border border-zinc-300 rounded-lg bg-white text-zinc-800 focus:border-[#EA580C] focus:outline-none"
            >
              <option value="">All Positions</option>
              {positions.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.title}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by status"
              value={filters.status}
              onChange={(e) => {
                setFilters({ ...filters, status: e.target.value });
                setPage(1);
              }}
              className="px-3 py-2 text-sm border border-zinc-300 rounded-lg bg-white text-zinc-800 focus:border-[#EA580C] focus:outline-none"
            >
              <option value="All">All Statuses</option>
              <option value="Pending Screening">Pending Screening (New + HR Screening)</option>
              {APPLICATION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border transition-colors cursor-pointer ${
                showAdvanced || activeFilterCount > 0
                  ? 'border-[#EA580C] text-[#C2410C] bg-orange-50/50'
                  : 'border-zinc-300 text-zinc-700 bg-white hover:bg-zinc-50'
              }`}
            >
              <Filter className="w-4 h-4" />
              Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
            </button>

            {(activeFilterCount > 0 || filters.search) && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-zinc-500 hover:text-zinc-900 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" /> Reset
              </button>
            )}
          </div>
        </div>

        {showAdvanced && (
          <div className="pt-4 border-t border-zinc-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">Location (City/State/PIN)</label>
              <input
                type="text"
                value={filters.location}
                onChange={(e) => {
                  setFilters({ ...filters, location: e.target.value });
                  setPage(1);
                }}
                placeholder="e.g., Mumbai"
                className="w-full px-3 py-1.5 text-sm border border-zinc-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">Notice Period</label>
              <select
                value={filters.noticePeriod}
                onChange={(e) => {
                  setFilters({ ...filters, noticePeriod: e.target.value });
                  setPage(1);
                }}
                className="w-full px-3 py-1.5 text-sm border border-zinc-300 rounded-lg bg-white"
              >
                <option value="All">Any Notice Period</option>
                {NOTICE_PERIOD_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1">Min Exp (yrs)</label>
                <input
                  type="number"
                  min={0}
                  value={filters.minExp}
                  onChange={(e) => {
                    setFilters({ ...filters, minExp: e.target.value });
                    setPage(1);
                  }}
                  placeholder="0"
                  className="w-full px-2.5 py-1.5 text-sm font-mono border border-zinc-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1">Max Exp (yrs)</label>
                <input
                  type="number"
                  min={0}
                  value={filters.maxExp}
                  onChange={(e) => {
                    setFilters({ ...filters, maxExp: e.target.value });
                    setPage(1);
                  }}
                  placeholder="15"
                  className="w-full px-2.5 py-1.5 text-sm font-mono border border-zinc-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1">Min Exp. Salary</label>
                <input
                  type="number"
                  min={0}
                  value={filters.minSalary}
                  onChange={(e) => {
                    setFilters({ ...filters, minSalary: e.target.value });
                    setPage(1);
                  }}
                  placeholder="INR"
                  className="w-full px-2.5 py-1.5 text-sm font-mono border border-zinc-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 mb-1">Max Exp. Salary</label>
                <input
                  type="number"
                  min={0}
                  value={filters.maxSalary}
                  onChange={(e) => {
                    setFilters({ ...filters, maxSalary: e.target.value });
                    setPage(1);
                  }}
                  placeholder="INR"
                  className="w-full px-2.5 py-1.5 text-sm font-mono border border-zinc-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">Applied From Date</label>
              <input
                type="date"
                value={filters.dateFrom}
                onChange={(e) => {
                  setFilters({ ...filters, dateFrom: e.target.value, period: '' });
                  setPage(1);
                }}
                className="w-full px-3 py-1.5 text-sm font-mono border border-zinc-300 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-600 mb-1">Applied To Date</label>
              <input
                type="date"
                value={filters.dateTo}
                onChange={(e) => {
                  setFilters({ ...filters, dateTo: e.target.value, period: '' });
                  setPage(1);
                }}
                className="w-full px-3 py-1.5 text-sm font-mono border border-zinc-300 rounded-lg"
              />
            </div>

            <div className="sm:col-span-2 flex items-end pb-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={filters.includeDrafts}
                  onChange={(e) => {
                    setFilters({ ...filters, includeDrafts: e.target.checked });
                    setPage(1);
                  }}
                  className="rounded border-zinc-400 text-[#EA580C]"
                />
                Include saved draft registrations
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Candidate Table */}
      <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        {error ? (
          <div className="p-6 text-sm text-red-700">{error}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-zinc-50 border-b border-zinc-200 text-xs font-semibold text-zinc-600">
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('fullName')}
                      className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer"
                    >
                      Candidate Name <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('positionTitle')}
                      className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer"
                    >
                      Applied Position <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('location')}
                      className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer"
                    >
                      Location <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('experience')}
                      className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer"
                    >
                      Experience <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('currentSalary')}
                      className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer"
                    >
                      Current Salary <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('expectedSalary')}
                      className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer"
                    >
                      Expected Salary <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4">Notice Period</th>
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('status')}
                      className="inline-flex items-center gap-1 hover:text-zinc-900 cursor-pointer"
                    >
                      Status <ArrowUpDown className="w-3 h-3" />
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 text-sm">
                {loading ? (
                  Array.from({ length: 6 }).map((_, idx) => (
                    <tr key={idx}>
                      <td colSpan={9} className="py-4 px-4">
                        <div className="h-5 bg-zinc-100 rounded animate-pulse" />
                      </td>
                    </tr>
                  ))
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-zinc-500">
                      <p className="text-sm">No candidates match the selected filters.</p>
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="mt-2 text-xs font-semibold text-[#EA580C] hover:underline cursor-pointer"
                      >
                        Clear all filters
                      </button>
                    </td>
                  </tr>
                ) : (
                  items.map((c) => (
                    <tr
                      key={c.id}
                      onClick={() => onSelectCandidate(c.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectCandidate(c.id);
                        }
                      }}
                      tabIndex={0}
                      className="hover:bg-orange-50/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-zinc-900">
                          {c.fullName}
                          {c.isDraft && (
                            <span className="ml-2 text-[11px] font-medium text-amber-700">
                              (Draft)
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-mono text-zinc-500">
                          {c.candidateCode} · {c.submittedAt.slice(0, 10)}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-zinc-800">{c.positionTitle}</td>
                      <td className="py-3.5 px-4 text-zinc-600 text-xs">
                        {[c.city, c.state].filter(Boolean).join(', ') || '—'}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-zinc-700">
                        {formatExperience(c.totalExperienceYears, c.totalExperienceMonths)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-zinc-700">
                        {formatInr(c.currentMonthlySalaryInr)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums font-medium text-zinc-900">
                        {formatInr(c.expectedMonthlySalaryInr)}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-zinc-600">
                        {displayNoticePeriod(c.noticePeriod, c.customNoticePeriod)}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium">
                        <span className={statusTextColor(c.status)}>{c.status}</span>
                        {c.aiStatus && (
                          <div className="text-[11px] text-zinc-400 font-normal mt-0.5">
                            AI: {c.aiStatus}
                          </div>
                        )}
                      </td>
                      <td
                        className="py-3.5 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectCandidate(c.id)}
                          className="text-xs font-semibold text-[#EA580C] hover:text-[#C2410C] cursor-pointer"
                        >
                          Manage
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-zinc-200 bg-zinc-50/50 flex items-center justify-between text-xs text-zinc-600">
          <span className="font-mono tabular-nums">
            Page {page} of {totalPages} ({total} total)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-zinc-300 rounded-md hover:bg-zinc-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-white border border-zinc-300 rounded-md hover:bg-zinc-50 disabled:opacity-40 cursor-pointer"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
