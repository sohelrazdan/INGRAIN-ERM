import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, Copy, Cpu, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { AI_ANALYSIS_STATUSES, type ResumeAiAnalysis } from '../shared/types';

interface AiInsightsViewProps {
  onSelectCandidate: (candidateId: number) => void;
}

type AiListItem = ResumeAiAnalysis & {
  candidateCode: string;
  candidateName: string;
  positionTitle: string;
  recruitmentStatus: string;
  location: string;
};

export function AiInsightsView({ onSelectCandidate }: AiInsightsViewProps) {
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [items, setItems] = useState<AiListItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [ollamaCheck, setOllamaCheck] = useState<{
    reachable: boolean;
    baseUrl: string;
    models: string[];
    error?: string;
  } | null>(null);
  const [aiSettings, setAiSettings] = useState<{
    ollamaEnabled: boolean;
    ollamaModel: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const res = await api.getAiAnalyses(statusFilter);
      setCounts(res.counts);
      setItems(res.items);
      setError(null);
      if (res.items.length > 0 && !res.items.some((i) => i.id === selectedId)) {
        setSelectedId(res.items[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load AI resume analyses.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, selectedId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const checkOllama = useCallback(async () => {
    try {
      const res = await api.testOllama();
      setOllamaCheck(res);
    } catch (err) {
      setOllamaCheck({
        reachable: false,
        baseUrl: 'local Ollama',
        models: [],
        error: err instanceof Error ? err.message : 'Unable to test Ollama connection.',
      });
    }
  }, []);

  useEffect(() => {
    void checkOllama();
    api
      .getSettings()
      .then((res) =>
        setAiSettings({
          ollamaEnabled: res.settings.ollamaEnabled,
          ollamaModel: res.settings.ollamaModel,
        })
      )
      .catch(() => {});
  }, [checkOllama]);

  const handleRetryFailed = async () => {
    setRetrying(true);
    try {
      await api.retryFailedAi();
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to retry failed analyses.');
    } finally {
      setRetrying(false);
    }
  };

  const selected = items.find((i) => i.id === selectedId) || items[0] || null;

  const copySummary = async (item: AiListItem) => {
    const text = [
      `${item.candidateName} (${item.candidateCode}) — ${item.positionTitle}`,
      '',
      item.professionalSummary || '',
      '',
      'Suggested Interview Questions:',
      ...item.interviewQuestions.map((q, idx) => `${idx + 1}. ${q}`),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(item.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900">AI Insights (Local Ollama)</h1>
          <p className="text-sm text-zinc-500 mt-1">
            Structured resume analyses, suggested interview questions, and form-to-resume verification processed strictly on INGRAIN&apos;s local Ollama server.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void checkOllama()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 bg-white border border-zinc-300 hover:bg-zinc-50 rounded-lg cursor-pointer"
          >
            <Cpu className="w-3.5 h-3.5" /> Test Local Ollama
          </button>
          <button
            type="button"
            disabled={retrying || (counts.Failed || 0) === 0}
            onClick={() => void handleRetryFailed()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-40 rounded-lg cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
            Retry Failed ({counts.Failed || 0})
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {/* Ollama Local Service Banner */}
      {ollamaCheck && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
            aiSettings && !aiSettings.ollamaEnabled
              ? 'bg-zinc-50 border-zinc-200 text-zinc-700'
              : ollamaCheck.reachable
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-zinc-50 border-zinc-200 text-zinc-700'
          }`}
        >
          <div>
            <strong>Local Ollama Endpoint:</strong>{' '}
            <span className="font-mono">{ollamaCheck.baseUrl}</span>
            {aiSettings ? (
              <>
                {' · '}Model: <span className="font-mono">{aiSettings.ollamaModel}</span>
              </>
            ) : null}
            {' · '}
            {aiSettings && !aiSettings.ollamaEnabled
              ? 'AI processing is currently disabled in AI Settings.'
              : ollamaCheck.reachable
              ? `Connected (${ollamaCheck.models.length} local model${ollamaCheck.models.length === 1 ? '' : 's'} available: ${ollamaCheck.models.join(', ') || 'none pulled'})`
              : `Not reachable from current host (${ollamaCheck.error || 'service offline'}). Previously completed analyses remain available below; click Retry once local Ollama is running.`}
          </div>
        </div>
      )}

      {/* Status Filter Segmented Bar */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-zinc-200/70 rounded-lg w-fit">
        {(['All', ...AI_ANALYSIS_STATUSES] as const).map((st) => {
          const cnt =
            st === 'All'
              ? Object.values(counts).reduce((a, b) => a + b, 0)
              : counts[st] || 0;
          return (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white text-zinc-900 shadow-xs'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              {st} <span className="font-mono text-[11px] text-zinc-400 ml-1">{cnt}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="h-80 bg-white border border-zinc-200 rounded-xl animate-pulse" />
      ) : items.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-xl p-10 text-center text-sm text-zinc-500">
          No AI analyses found in this status filter. Open any candidate profile to trigger local Ollama analysis.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left List */}
          <div className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl divide-y divide-zinc-100 overflow-hidden">
            {items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedId(item.id)}
                className={`w-full text-left p-4 transition-colors cursor-pointer ${
                  selected?.id === item.id ? 'bg-orange-50/50' : 'hover:bg-zinc-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-900 truncate">
                    {item.candidateName}
                  </span>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      item.status === 'Completed'
                        ? 'text-emerald-700'
                        : item.status === 'Failed'
                        ? 'text-red-700'
                        : item.status === 'Manual Review Required'
                        ? 'text-amber-700'
                        : 'text-zinc-600'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>
                <div className="text-xs text-zinc-500 mt-0.5">
                  {item.positionTitle} · <span className="font-mono">{item.candidateCode}</span>
                </div>
                <div className="text-[11px] text-zinc-400 mt-1">
                  Stage: {item.recruitmentStatus} · Updated{' '}
                  {new Date(item.updatedAt).toLocaleDateString('en-IN')}
                </div>
              </button>
            ))}
          </div>

          {/* Right Detail Pane */}
          {selected && (
            <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-zinc-100 pb-4">
                <div>
                  <h2 className="text-lg font-semibold text-zinc-900">{selected.candidateName}</h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {selected.positionTitle} · {selected.candidateCode} · Model:{' '}
                    {selected.modelName || 'local Ollama'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {selected.status === 'Completed' && (
                    <button
                      type="button"
                      onClick={() => void copySummary(selected)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-50 cursor-pointer"
                    >
                      {copiedId === selected.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedId === selected.id ? 'Copied' : 'Copy Summary'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectCandidate(selected.candidateId)}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-zinc-900 hover:bg-zinc-800 rounded-lg cursor-pointer"
                  >
                    Open Full Profile
                  </button>
                </div>
              </div>

              {selected.status === 'Completed' ? (
                <div className="space-y-5 text-sm">
                  <div className="rounded-lg bg-amber-50/80 border border-amber-200 px-3.5 py-2 text-xs text-amber-900">
                    <strong>AI Generated — Verify Before Use.</strong> Verify extracted facts against the original uploaded resume before hiring decisions.
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-zinc-500 mb-1.5">
                      Professional Summary
                    </h3>
                    <p className="text-zinc-800 leading-relaxed">{selected.professionalSummary}</p>
                  </div>

                  <div className="pt-3 border-t border-zinc-100">
                    <h3 className="text-xs font-semibold text-zinc-500 mb-1.5">
                      Job-Relevant Experience
                    </h3>
                    <p className="text-zinc-800 leading-relaxed">{selected.jobRelevantExperience}</p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-3 border-t border-zinc-100">
                    <div>
                      <h3 className="text-xs font-semibold text-zinc-500 mb-2">Key Strengths</h3>
                      <ul className="list-disc pl-4 space-y-1 text-zinc-700 text-xs">
                        {selected.keyStrengths.map((s, idx) => (
                          <li key={idx}>{s}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h3 className="text-xs font-semibold text-zinc-500 mb-2">
                        Information Requiring Verification
                      </h3>
                      <ul className="list-disc pl-4 space-y-1 text-zinc-700 text-xs">
                        {selected.verificationItems.map((v, idx) => (
                          <li key={idx}>{v}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-zinc-100">
                    <h3 className="text-xs font-semibold text-zinc-500 mb-2">
                      Suggested Interview Questions
                    </h3>
                    <ol className="list-decimal pl-5 space-y-1.5 text-zinc-800 text-xs">
                      {selected.interviewQuestions.map((q, idx) => (
                        <li key={idx}>{q}</li>
                      ))}
                    </ol>
                  </div>

                  <p className="pt-3 border-t border-zinc-100 text-[11px] text-zinc-500">
                    {selected.aiLimitationsNote}
                  </p>
                </div>
              ) : (
                <div className="p-4 rounded-lg bg-zinc-50 border border-zinc-200 text-sm text-zinc-700 flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">{selected.status}</div>
                    <p className="text-xs mt-1 text-zinc-600">
                      {selected.errorMessage || 'Analysis is waiting in the local Ollama queue.'}
                    </p>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.triggerAiAnalysis(selected.candidateId);
                        await loadData();
                      }}
                      className="mt-3 px-3 py-1.5 text-xs font-semibold text-white bg-[#EA580C] rounded-md cursor-pointer"
                    >
                      Retry / Regenerate Now
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
