import React, { useCallback, useEffect, useState } from 'react';
import { Edit3, Plus, Power, Users } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { HrUser, JobPosition } from '../shared/types';

interface JobPositionsViewProps {
  currentUser: HrUser;
  onViewCandidatesByPosition: (positionId: number) => void;
}

const EMPTY_FORM = {
  title: '',
  department: 'Architecture',
  minExperienceYears: '0',
  maxExperienceYears: '',
  description: '',
  mandatorySkills: '',
  preferredSkills: '',
  isActive: true,
};

export function JobPositionsView({
  currentUser,
  onViewCandidatesByPosition,
}: JobPositionsViewProps) {
  const [positions, setPositions] = useState<JobPosition[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const loadPositions = useCallback(async () => {
    try {
      const res = await api.getPositions();
      setPositions(res.positions);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load job positions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPositions();
  }, [loadPositions]);

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setModalError(null);
    setModalOpen(true);
  };

  const openEdit = (pos: JobPosition) => {
    setEditingId(pos.id);
    setForm({
      title: pos.title,
      department: pos.department,
      minExperienceYears: String(pos.minExperienceYears),
      maxExperienceYears: pos.maxExperienceYears !== null ? String(pos.maxExperienceYears) : '',
      description: pos.description,
      mandatorySkills: pos.mandatorySkills.join(', '),
      preferredSkills: pos.preferredSkills.join(', '),
      isActive: pos.isActive,
    });
    setModalError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setModalError(null);
    try {
      const payload = {
        title: form.title.trim(),
        department: form.department.trim() || 'Architecture',
        minExperienceYears: Number(form.minExperienceYears || 0),
        maxExperienceYears:
          form.maxExperienceYears.trim() !== '' ? Number(form.maxExperienceYears) : null,
        description: form.description.trim(),
        mandatorySkills: form.mandatorySkills
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        preferredSkills: form.preferredSkills
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        isActive: form.isActive,
      };
      if (editingId) {
        await api.updatePosition(editingId, payload);
      } else {
        await api.createPosition(payload);
      }
      setModalOpen(false);
      await loadPositions();
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Unable to save job position.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (id: number) => {
    try {
      await api.togglePosition(id);
      await loadPositions();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to change position status.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900">Job Positions</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Define INGRAIN Architects roles, experience benchmarks, and job descriptions used by local Ollama AI analysis.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Add Job Position
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-44 bg-white border border-zinc-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {positions.map((pos) => (
            <div
              key={pos.id}
              className={`bg-white border rounded-xl p-5 flex flex-col justify-between transition-colors ${
                pos.isActive ? 'border-zinc-200' : 'border-zinc-200 bg-zinc-50/70 opacity-75'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-900">{pos.title}</h2>
                    <div className="text-xs text-zinc-500 mt-0.5">
                      {pos.department} · {pos.minExperienceYears}–{pos.maxExperienceYears ?? '+'}{' '}
                      yrs experience ·{' '}
                      <span className={pos.isActive ? 'text-emerald-700 font-medium' : 'text-zinc-500'}>
                        {pos.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-lg font-mono font-semibold tabular-nums text-zinc-900">
                      {pos.candidateCount ?? 0}
                    </div>
                    <div className="text-[11px] text-zinc-500">applicants</div>
                  </div>
                </div>

                {pos.description && (
                  <p className="mt-3 text-xs text-zinc-600 leading-relaxed line-clamp-3">
                    {pos.description}
                  </p>
                )}

                <div className="mt-3.5 space-y-1 text-xs">
                  {pos.mandatorySkills.length > 0 && (
                    <div className="text-zinc-700">
                      <span className="font-semibold text-zinc-900">Mandatory:</span>{' '}
                      {pos.mandatorySkills.join(' · ')}
                    </div>
                  )}
                  {pos.preferredSkills.length > 0 && (
                    <div className="text-zinc-500">
                      <span className="font-medium text-zinc-700">Preferred:</span>{' '}
                      {pos.preferredSkills.join(' · ')}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-5 pt-3.5 border-t border-zinc-100 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onViewCandidatesByPosition(pos.id)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#EA580C] hover:text-[#C2410C] cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" /> View Candidates ({pos.candidateCount ?? 0})
                </button>
                {currentUser.role === 'admin' && (
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => openEdit(pos)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggle(pos.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
                    >
                      <Power className="w-3.5 h-3.5" /> {pos.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-zinc-900/60 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="bg-white rounded-2xl w-full max-w-2xl p-6 shadow-xl my-8"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold text-zinc-900 mb-4">
              {editingId ? 'Edit Job Position' : 'Add New Job Position'}
            </h2>
            {modalError && (
              <div
                role="alert"
                className="mb-4 rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700"
              >
                {modalError}
              </div>
            )}
            <form onSubmit={handleSubmit} className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pos-title" className="block text-xs font-medium text-zinc-700 mb-1">
                    Job Title *
                  </label>
                  <input
                    id="pos-title"
                    type="text"
                    required
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="e.g., BIM Coordinator"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="pos-dept" className="block text-xs font-medium text-zinc-700 mb-1">
                    Department *
                  </label>
                  <input
                    id="pos-dept"
                    type="text"
                    required
                    value={form.department}
                    onChange={(e) => setForm({ ...form, department: e.target.value })}
                    placeholder="Architecture / Interiors / Contracts"
                    className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="pos-min-exp" className="block text-xs font-medium text-zinc-700 mb-1">
                    Min Experience (Years)
                  </label>
                  <input
                    id="pos-min-exp"
                    type="number"
                    min={0}
                    step={0.5}
                    value={form.minExperienceYears}
                    onChange={(e) => setForm({ ...form, minExperienceYears: e.target.value })}
                    className="w-full px-3 py-2 font-mono border border-zinc-300 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="pos-max-exp" className="block text-xs font-medium text-zinc-700 mb-1">
                    Max Experience (Years)
                  </label>
                  <input
                    id="pos-max-exp"
                    type="number"
                    min={0}
                    step={0.5}
                    value={form.maxExperienceYears}
                    onChange={(e) => setForm({ ...form, maxExperienceYears: e.target.value })}
                    placeholder="Optional"
                    className="w-full px-3 py-2 font-mono border border-zinc-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="pos-desc" className="block text-xs font-medium text-zinc-700 mb-1">
                  Job Description (used by local Ollama for job-specific AI summaries &amp; interview questions)
                </label>
                <textarea
                  id="pos-desc"
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Describe studio responsibilities, deliverables, and site/client expectations..."
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                />
              </div>

              <div>
                <label htmlFor="pos-mandatory" className="block text-xs font-medium text-zinc-700 mb-1">
                  Mandatory Technical Skills (comma-separated)
                </label>
                <input
                  id="pos-mandatory"
                  type="text"
                  value={form.mandatorySkills}
                  onChange={(e) => setForm({ ...form, mandatorySkills: e.target.value })}
                  placeholder="AutoCAD, Revit BIM, Working Drawings"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                />
              </div>

              <div>
                <label htmlFor="pos-preferred" className="block text-xs font-medium text-zinc-700 mb-1">
                  Preferred Technical Skills (comma-separated)
                </label>
                <input
                  id="pos-preferred"
                  type="text"
                  value={form.preferredSkills}
                  onChange={(e) => setForm({ ...form, preferredSkills: e.target.value })}
                  placeholder="Lumion, Rhino 3D, IGBC AP"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-zinc-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-zinc-700 border border-zinc-300 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {saving ? 'Saving...' : editingId ? 'Update Position' : 'Create Position'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
