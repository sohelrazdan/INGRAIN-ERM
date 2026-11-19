import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Calendar, Download, Plus, Search } from 'lucide-react';
import { api } from '../lib/api';
import type { CandidateListItem, DashboardSummary } from '../shared/types';
import { displayNoticePeriod, formatExperience, formatInr } from '../shared/validation';

interface DashboardViewProps {
  onSelectCandidate: (candidateId: number) => void;
  onNavigateFilteredCandidates: (filter: { status?: string; period?: string }) => void;
  onAddCandidate: () => void;
}

const CHART_COLORS = ['#EA580C', '#18181B', '#52525B', '#71717A', '#A1A1AA', '#D4D4D8', '#F97316'];

export function DashboardView({
  onSelectCandidate,
  onNavigateFilteredCandidates,
  onAddCandidate,
}: DashboardViewProps) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [recentCandidates, setRecentCandidates] = useState<CandidateListItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api.getDashboardSummary(),
      api.getCandidates({ page: 1, pageSize: 10, sortBy: 'submittedAt', sortDir: 'desc' }),
    ])
      .then(([sum, list]) => {
        if (!active) return;
        setSummary(sum);
        setRecentCandidates(list.items);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filteredRecent = recentCandidates.filter((c) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      c.fullName.toLowerCase().includes(q) ||
      c.candidateCode.toLowerCase().includes(q) ||
      c.positionTitle.toLowerCase().includes(q) ||
      c.city.toLowerCase().includes(q) ||
      c.status.toLowerCase().includes(q)
    );
  });

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-zinc-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 bg-white border border-zinc-200 rounded-xl animate-pulse" />
          <div className="h-72 bg-white border border-zinc-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="bg-white border border-red-200 rounded-xl p-6 text-sm text-red-700">
        {error || 'Unable to load dashboard metrics.'}
      </div>
    );
  }

  const kpiCards = [
    {
      label: 'Total Candidates',
      value: summary.counts.totalCandidates,
      accent: false,
      filter: {},
    },
    {
      label: 'Applications This Month',
      value: summary.counts.applicationsThisMonth,
      accent: false,
      filter: { period: 'this_month' },
    },
    {
      label: 'New Applications Today',
      value: summary.counts.newToday,
      accent: summary.counts.newToday > 0,
      filter: { period: 'today' },
    },
    {
      label: 'Pending Screening',
      value: summary.counts.pendingScreening,
      accent: false,
      filter: { status: 'Pending Screening' },
    },
    {
      label: 'Shortlisted Candidates',
      value: summary.counts.shortlisted,
      accent: false,
      filter: { status: 'Shortlisted' },
    },
    {
      label: 'Interviews Scheduled',
      value: summary.counts.interviewsScheduled,
      accent: false,
      filter: { status: 'Interview Scheduled' },
    },
    {
      label: 'Selected Candidates',
      value: summary.counts.selected,
      accent: false,
      filter: { status: 'Selected' },
    },
    {
      label: 'Hired Candidates',
      value: summary.counts.hired,
      accent: false,
      filter: { status: 'Hired' },
    },
  ];

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900">Recruitment Dashboard</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Live hiring overview across INGRAIN Architects studios and departments. Click any metric card to filter candidates.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() =>
              void api
                .downloadFile(api.reportExportUrl('all_candidates', 'xlsx', {}), 'INGRAIN_all_candidates.xlsx')
                .catch((err) => setError(err instanceof Error ? err.message : 'Export failed.'))
            }
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-zinc-700 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={onAddCandidate}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Candidate
          </button>
        </div>
      </div>

      {/* Top Summary Cards */}
      <section aria-label="Recruitment KPI Summary">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {kpiCards.map((card) => (
            <button
              key={card.label}
              type="button"
              onClick={() => onNavigateFilteredCandidates(card.filter)}
              className="text-left bg-white border border-zinc-200 hover:border-[#EA580C] rounded-xl p-5 transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.02)] cursor-pointer group"
            >
              <div className="text-xs font-medium text-zinc-500 group-hover:text-zinc-700 transition-colors">
                {card.label}
              </div>
              <div
                className={`mt-2 text-3xl font-semibold font-mono tabular-nums ${
                  card.accent ? 'text-[#EA580C]' : 'text-zinc-900'
                }`}
              >
                {card.value}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Recruitment Charts Grid */}
      <section aria-label="Recruitment Analytics" className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Monthly Applications */}
        <div className="lg:col-span-6 bg-white border border-zinc-200 rounded-xl p-5">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-zinc-900">Monthly Applications Received</h2>
            <p className="text-xs text-zinc-500 mt-0.5">Application inflow by calendar month</p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.charts.monthlyApplications} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F4F4F5" />
                <XAxis dataKey="month" tick={{ fontSize: 12, fill: '#71717A' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#71717A' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ borderRadius: 8, border: '1px solid #E4E4E7', fontSize: 12 }}
                />
                <Bar dataKey="count" name="Applications" fill="#EA580C" radius={[4, 4, 0, 0]} maxBarSize={42} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Applications by Job Position */}
        <div className="lg:col-span-6 bg-white border border-zinc-200 rounded-xl p-5">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-zinc-900">Applications by Job Position</h2>
            <p className="text-xs text-zinc-500 mt-0.5">Active candidate volume per studio role</p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={summary.charts.byPosition}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#F4F4F5" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: '#71717A' }} axisLine={false} tickLine={false} />
                <YAxis
                  type="category"
                  dataKey="position"
                  width={168}
                  tickFormatter={(v: string) => (v.length > 22 ? `${v.slice(0, 21)}…` : v)}
                  tick={{ fontSize: 11, fill: '#3F3F46' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #E4E4E7', fontSize: 12 }} />
                <Bar dataKey="count" name="Candidates" fill="#18181B" radius={[0, 4, 4, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Recruitment Status Distribution */}
        <div className="lg:col-span-4 bg-white border border-zinc-200 rounded-xl p-5">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-zinc-900">Status Distribution</h2>
            <p className="text-xs text-zinc-500 mt-0.5">Current pipeline breakdown</p>
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={summary.charts.byStatus}
                  dataKey="count"
                  nameKey="status"
                  cx="50%"
                  cy="50%"
                  innerRadius={44}
                  outerRadius={74}
                  paddingAngle={2}
                >
                  {summary.charts.byStatus.map((entry, idx) => (
                    <Cell key={entry.status} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #E4E4E7', fontSize: 12 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
            {summary.charts.byStatus.map((item, idx) => (
              <div key={item.status} className="flex items-center justify-between text-zinc-600">
                <span className="truncate pr-2" style={{ color: idx === 0 ? '#EA580C' : undefined }}>
                  {item.status}
                </span>
                <span className="font-mono tabular-nums font-medium text-zinc-900">{item.count}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Candidates by Experience Range */}
        <div className="lg:col-span-4 bg-white border border-zinc-200 rounded-xl p-5">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-zinc-900">Candidates by Experience</h2>
            <p className="text-xs text-zinc-500 mt-0.5">Years of industry experience</p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.charts.byExperience} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F4F4F5" />
                <XAxis dataKey="range" tick={{ fontSize: 11, fill: '#71717A' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#71717A' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #E4E4E7', fontSize: 12 }} />
                <Bar dataKey="count" name="Candidates" fill="#52525B" radius={[4, 4, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Candidates by Notice Period */}
        <div className="lg:col-span-4 bg-white border border-zinc-200 rounded-xl p-5">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-zinc-900">Candidates by Notice Period</h2>
            <p className="text-xs text-zinc-500 mt-0.5">Joining availability profile</p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.charts.byNoticePeriod} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F4F4F5" />
                <XAxis dataKey="noticePeriod" tick={{ fontSize: 10, fill: '#71717A' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#71717A' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 8, border: '1px solid #E4E4E7', fontSize: 12 }} />
                <Bar dataKey="count" name="Candidates" fill="#EA580C" radius={[4, 4, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Scheduled Interviews Panel */}
      <section className="bg-white border border-zinc-200 rounded-xl p-5">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">Scheduled Interviews</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Upcoming candidate interviews across INGRAIN Architects panels
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-zinc-500">
            {summary.upcomingInterviews.length} scheduled
          </span>
        </div>

        {summary.upcomingInterviews.length === 0 ? (
          <div className="py-8 text-center text-sm text-zinc-500 border-t border-zinc-100">
            No upcoming interviews scheduled. Open any candidate profile to schedule a Telephonic, Video Call, or Physical interview.
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 border-t border-zinc-100">
            {summary.upcomingInterviews.map((iv) => (
              <button
                key={iv.id}
                type="button"
                onClick={() => onSelectCandidate(iv.candidateId)}
                className="w-full py-3.5 px-2 hover:bg-zinc-50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div>
                  <div className="text-sm font-semibold text-zinc-900">
                    {iv.candidateName}{' '}
                    <span className="font-mono text-xs font-normal text-zinc-500 ml-1">
                      {iv.candidateCode}
                    </span>
                  </div>
                  <div className="text-xs text-zinc-500 mt-0.5">
                    {iv.positionTitle} · {iv.interviewType} · Interviewer: {iv.interviewerName}
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs font-mono tabular-nums text-zinc-700 shrink-0">
                  <Calendar className="w-3.5 h-3.5 text-[#EA580C]" />
                  {new Date(iv.scheduledAt).toLocaleString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Recent Candidate Applications Table */}
      <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">Recent Candidate Applications</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Click any candidate row to open their complete profile, documents, and AI summary.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search recent candidates..."
                aria-label="Search recent candidates"
                className="pl-9 pr-3 py-1.5 text-sm border border-zinc-300 rounded-lg w-56 focus:border-[#EA580C] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => onNavigateFilteredCandidates({})}
              className="text-xs font-semibold text-[#EA580C] hover:text-[#C2410C] whitespace-nowrap cursor-pointer"
            >
              View All
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-zinc-50 border-b border-zinc-200 text-xs font-semibold text-zinc-600">
                <th className="py-3 px-4">Candidate Name</th>
                <th className="py-3 px-4">Applied Position</th>
                <th className="py-3 px-4">Location</th>
                <th className="py-3 px-4">Experience</th>
                <th className="py-3 px-4 text-right">Current Salary</th>
                <th className="py-3 px-4 text-right">Expected Salary</th>
                <th className="py-3 px-4">Notice Period</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 text-sm">
              {filteredRecent.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-zinc-500">
                    No matching candidate applications found.
                  </td>
                </tr>
              ) : (
                filteredRecent.map((c) => (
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
                    <td className="py-3 px-4">
                      <div className="font-medium text-zinc-900">{c.fullName}</div>
                      <div className="text-xs font-mono text-zinc-500">{c.candidateCode}</div>
                    </td>
                    <td className="py-3 px-4 text-zinc-800">{c.positionTitle}</td>
                    <td className="py-3 px-4 text-zinc-600">
                      {[c.city, c.state].filter(Boolean).join(', ') || '—'}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-zinc-700">
                      {formatExperience(c.totalExperienceYears, c.totalExperienceMonths)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-zinc-700">
                      {formatInr(c.currentMonthlySalaryInr)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-zinc-900 font-medium">
                      {formatInr(c.expectedMonthlySalaryInr)}
                    </td>
                    <td className="py-3 px-4 text-zinc-600 text-xs">
                      {displayNoticePeriod(c.noticePeriod, c.customNoticePeriod)}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-zinc-800">
                      <span className={statusTextColor(c.status)}>{c.status}</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function statusTextColor(status: string): string {
  switch (status) {
    case 'Hired':
    case 'Selected':
      return 'text-emerald-700';
    case 'Shortlisted':
    case 'Interview Scheduled':
      return 'text-[#C2410C]';
    case 'Rejected':
    case 'Withdrawn':
      return 'text-red-700';
    case 'On Hold':
      return 'text-amber-700';
    default:
      return 'text-zinc-700';
  }
}
