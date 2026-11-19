import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Database,
  History,
  KeyRound,
  Plus,
  Shield,
  Users,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { AuditLogRecord, HrUser, SystemSettings } from '../shared/types';
import { formatFileSize } from '../shared/validation';

interface SettingsViewProps {
  currentUser: HrUser;
}

type SettingsTab = 'ollama' | 'users' | 'backups' | 'audit' | 'account';

export function SettingsView({ currentUser }: SettingsViewProps) {
  const isAdmin = currentUser.role === 'admin';
  const [tab, setTab] = useState<SettingsTab>(isAdmin ? 'ollama' : 'account');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Ollama settings
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [testingOllama, setTestingOllama] = useState(false);
  const [ollamaTest, setOllamaTest] = useState<{
    reachable: boolean;
    baseUrl: string;
    models: string[];
    error?: string;
  } | null>(null);

  // Users
  const [users, setUsers] = useState<HrUser[]>([]);
  const [newUser, setNewUser] = useState({
    fullName: '',
    email: '',
    password: '',
    role: 'hr_user' as 'admin' | 'hr_user',
  });

  // Backups
  const [backups, setBackups] = useState<
    { id: string; createdAt: string; dbSizeBytes: number; uploadsCount: number; path: string }[]
  >([]);
  const [runningBackup, setRunningBackup] = useState(false);

  // Audit Logs
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [auditSearch, setAuditSearch] = useState('');

  // Change Password
  const [pwForm, setPwForm] = useState({ current: '', next: '', confirm: '' });

  const flash = (msg: string) => {
    setNotice(msg);
    setError(null);
    setTimeout(() => setNotice(null), 4000);
  };

  const loadSettings = useCallback(async () => {
    try {
      const res = await api.getSettings();
      setSettings(res.settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load system settings.');
    }
  }, []);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await api.getUsers();
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load HR users.');
    }
  }, [isAdmin]);

  const loadBackups = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await api.getBackups();
      setBackups(res.backups);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load backups.');
    }
  }, [isAdmin]);

  const loadAudit = useCallback(
    async (q = '') => {
      if (!isAdmin) return;
      try {
        const res = await api.getAuditLogs(q);
        setAuditLogs(res.logs);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load audit logs.');
      }
    },
    [isAdmin]
  );

  useEffect(() => {
    void loadSettings();
    if (isAdmin) {
      void loadUsers();
      void loadBackups();
      void loadAudit();
    }
  }, [isAdmin, loadSettings, loadUsers, loadBackups, loadAudit]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      await api.updateSettings(settings);
      flash('Local Ollama & system settings saved.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save settings.');
    }
  };

  const handleTestOllama = async () => {
    if (!settings) return;
    setTestingOllama(true);
    try {
      const res = await api.testOllama(settings.ollamaBaseUrl);
      setOllamaTest(res);
    } catch (err) {
      setOllamaTest({
        reachable: false,
        baseUrl: settings.ollamaBaseUrl,
        models: [],
        error: err instanceof Error ? err.message : 'Unable to test Ollama connection.',
      });
    } finally {
      setTestingOllama(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createUser(newUser);
      setNewUser({ fullName: '', email: '', password: '', role: 'hr_user' });
      await loadUsers();
      flash('HR user account created.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to create HR user.');
    }
  };

  const handleCreateBackup = async () => {
    setRunningBackup(true);
    try {
      await api.createBackup();
      await loadBackups();
      flash('Database and uploaded files backup completed.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Backup failed.');
    } finally {
      setRunningBackup(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwForm.next !== pwForm.confirm) {
      setError('New password and confirmation do not match.');
      return;
    }
    try {
      await api.changePassword(pwForm.current, pwForm.next);
      setPwForm({ current: '', next: '', confirm: '' });
      flash('Password updated successfully.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to change password.');
    }
  };

  const allTabs: { id: SettingsTab; label: string; icon: React.ReactNode; adminOnly?: boolean }[] = [
    { id: 'ollama', label: 'Local Ollama AI', icon: <Cpu className="w-4 h-4" />, adminOnly: true },
    { id: 'users', label: 'HR Users', icon: <Users className="w-4 h-4" />, adminOnly: true },
    { id: 'backups', label: 'Backups & Server', icon: <Database className="w-4 h-4" />, adminOnly: true },
    { id: 'audit', label: 'Audit History', icon: <History className="w-4 h-4" />, adminOnly: true },
    { id: 'account', label: 'My Account', icon: <KeyRound className="w-4 h-4" /> },
  ];
  const tabs = allTabs.filter((t) => !t.adminOnly || isAdmin);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-zinc-900">Settings</h1>
        <p className="text-sm text-zinc-500 mt-1">
          Configure local Ollama AI, manage HR access roles, run server backups, and review audit trails.
        </p>
      </div>

      {notice && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Segmented Navigation */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-zinc-200/70 rounded-lg w-fit">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              tab === t.id ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {/* Local Ollama AI Configuration */}
      {tab === 'ollama' && isAdmin && settings && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-white border border-zinc-200 rounded-xl p-6 max-w-3xl space-y-5"
        >
          <div className="border-b border-zinc-100 pb-3">
            <h2 className="text-base font-semibold text-zinc-900">Local Ollama AI Engine</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Connect strictly to Ollama running on INGRAIN&apos;s local Windows server. Never expose port 11434 to the public internet.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <label htmlFor="ollama-url" className="block text-xs font-medium text-zinc-700 mb-1">
                OLLAMA_BASE_URL *
              </label>
              <input
                id="ollama-url"
                type="url"
                required
                value={settings.ollamaBaseUrl}
                onChange={(e) => setSettings({ ...settings, ollamaBaseUrl: e.target.value })}
                className="w-full px-3 py-2 font-mono text-sm border border-zinc-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="ollama-model" className="block text-xs font-medium text-zinc-700 mb-1">
                OLLAMA_MODEL *
              </label>
              <input
                id="ollama-model"
                type="text"
                required
                value={settings.ollamaModel}
                onChange={(e) => setSettings({ ...settings, ollamaModel: e.target.value })}
                placeholder="e.g., llama3.1:8b or qwen2.5:7b"
                className="w-full px-3 py-2 font-mono text-sm border border-zinc-300 rounded-lg"
              />
            </div>

            <div>
              <label htmlFor="ollama-timeout" className="block text-xs font-medium text-zinc-700 mb-1">
                Request Timeout (ms)
              </label>
              <input
                id="ollama-timeout"
                type="number"
                min={10000}
                step={5000}
                value={settings.ollamaTimeoutMs}
                onChange={(e) =>
                  setSettings({ ...settings, ollamaTimeoutMs: Number(e.target.value) })
                }
                className="w-full px-3 py-2 font-mono text-sm border border-zinc-300 rounded-lg"
              />
            </div>

            <div className="flex flex-col justify-center gap-2 pt-2">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.autoAiOnUpload}
                  onChange={(e) => setSettings({ ...settings, autoAiOnUpload: e.target.checked })}
                />
                Automatically analyze resumes upon upload
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-zinc-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.duplicateWarningEnabled}
                  onChange={(e) =>
                    setSettings({ ...settings, duplicateWarningEnabled: e.target.checked })
                  }
                />
                Warn HR on duplicate mobile / email detection
              </label>
            </div>
          </div>

          {ollamaTest && (
            <div
              className={`p-3.5 rounded-lg border text-xs ${
                ollamaTest.reachable
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}
            >
              {ollamaTest.reachable ? (
                <div>
                  <strong>Connected to {ollamaTest.baseUrl}</strong>
                  {ollamaTest.models.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {ollamaTest.models.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setSettings({ ...settings, ollamaModel: m })}
                          className="px-2.5 py-1 bg-white border border-emerald-300 rounded font-mono text-[11px] hover:bg-emerald-100 cursor-pointer"
                        >
                          Use {m}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <strong>Connection test failed:</strong> {ollamaTest.error}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-zinc-100">
            <button
              type="button"
              disabled={testingOllama}
              onClick={handleTestOllama}
              className="px-4 py-2 text-xs font-medium text-zinc-800 bg-white border border-zinc-300 hover:bg-zinc-50 rounded-lg cursor-pointer"
            >
              {testingOllama ? 'Testing Connection...' : 'Test Ollama Connection'}
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] rounded-lg cursor-pointer"
            >
              Save Configuration
            </button>
          </div>
        </form>
      )}

      {/* HR Users Management */}
      {tab === 'users' && isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-zinc-200">
              <h2 className="text-sm font-semibold text-zinc-900">Authorized HR Accounts</h2>
            </div>
            <div className="divide-y divide-zinc-100">
              {users.map((u) => (
                <div
                  key={u.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 text-sm"
                >
                  <div>
                    <div className="font-medium text-zinc-900">{u.fullName}</div>
                    <div className="text-xs text-zinc-500 font-mono">
                      {u.email} · {u.role === 'admin' ? 'Administrator' : 'HR User'} ·{' '}
                      <span className={u.isActive ? 'text-emerald-700' : 'text-red-700'}>
                        {u.isActive ? 'Active' : 'Deactivated'}
                      </span>
                    </div>
                  </div>
                  {u.id !== currentUser.id && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.toggleUser(u.id);
                        await loadUsers();
                      }}
                      className="text-xs font-medium text-zinc-700 hover:text-[#EA580C] cursor-pointer"
                    >
                      {u.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleCreateUser}
            className="lg:col-span-5 bg-white border border-zinc-200 rounded-xl p-5 space-y-4 text-sm"
          >
            <div className="flex items-center gap-2 border-b border-zinc-100 pb-3">
              <Plus className="w-4 h-4 text-[#EA580C]" />
              <h2 className="text-sm font-semibold text-zinc-900">Create HR User</h2>
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={newUser.fullName}
                onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Work Email *</label>
              <input
                type="email"
                required
                value={newUser.email}
                onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Initial Password (min 8 chars) *
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newUser.password}
                onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">Role</label>
              <select
                value={newUser.role}
                onChange={(e) =>
                  setNewUser({ ...newUser, role: e.target.value as 'admin' | 'hr_user' })
                }
                className="w-full px-3 py-2 border border-zinc-300 rounded-lg bg-white"
              >
                <option value="hr_user">HR User</option>
                <option value="admin">Administrator</option>
              </select>
            </div>
            <button
              type="submit"
              className="w-full py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] rounded-lg cursor-pointer"
            >
              Create Account
            </button>
          </form>
        </div>
      )}

      {/* Backups & Windows Server Deployment */}
      {tab === 'backups' && isAdmin && (
        <div className="space-y-6 max-w-4xl">
          <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-zinc-900">
                  Database &amp; Document Backups
                </h2>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Creates an online SQLite snapshot and copies all uploaded resumes and portfolios into protected backup storage.
                </p>
              </div>
              <button
                type="button"
                disabled={runningBackup}
                onClick={() => void handleCreateBackup()}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
              >
                {runningBackup ? 'Creating Backup...' : 'Run Backup Now'}
              </button>
            </div>

            {backups.length === 0 ? (
              <p className="text-xs text-zinc-500 pt-2 border-t border-zinc-100">
                No manual snapshots created yet. Click <strong>Run Backup Now</strong> or schedule{' '}
                <code className="font-mono">deployment\backup.ps1</code> in Windows Task Scheduler.
              </p>
            ) : (
              <div className="divide-y divide-zinc-100 border-t border-zinc-100">
                {backups.map((b) => (
                  <div key={b.id} className="py-3 flex items-center justify-between text-xs">
                    <div>
                      <div className="font-mono font-semibold text-zinc-900">{b.id}</div>
                      <div className="text-zinc-500 mt-0.5">
                        DB Size: {formatFileSize(b.dbSizeBytes)} · Files backed up: {b.uploadsCount}
                      </div>
                    </div>
                    <div className="font-mono text-zinc-500">
                      {new Date(b.createdAt).toLocaleString('en-IN')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-zinc-200 rounded-xl p-6 space-y-3 text-xs text-zinc-700">
            <h2 className="text-sm font-semibold text-zinc-900">
              INGRAIN Windows Server Deployment Reference
            </h2>
            <p>
              Target directory: <code className="font-mono">C:\INGRAIN-HR-RESUME</code> · Port:{' '}
              <code className="font-mono">3004</code> (automatically verified unused; never modifies
              Contract Management on 3001, Project Registration on 3003, PostgreSQL, Docker, or
              ONLYOFFICE).
            </p>
            <p>
              See <code className="font-mono">deployment/WINDOWS_SETUP_GUIDE.md</code>,{' '}
              <code className="font-mono">deployment/install-windows-service.ps1</code>,{' '}
              <code className="font-mono">deployment/backup.ps1</code>, and{' '}
              <code className="font-mono">deployment/restore.ps1</code> for persistent Windows
              service installation, HTTPS reverse proxy setup, and recovery procedures.
            </p>
          </div>
        </div>
      )}

      {/* Audit History */}
      {tab === 'audit' && isAdmin && (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-zinc-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#EA580C]" />
              <h2 className="text-sm font-semibold text-zinc-900">System Audit Log</h2>
            </div>
            <input
              type="search"
              value={auditSearch}
              onChange={(e) => {
                setAuditSearch(e.target.value);
                void loadAudit(e.target.value);
              }}
              placeholder="Filter audit events..."
              className="px-3 py-1.5 text-xs border border-zinc-300 rounded-lg w-64"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-zinc-50 border-b border-zinc-200 text-zinc-600 font-semibold">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">User</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Entity</th>
                  <th className="py-2.5 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {auditLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 px-4 font-mono text-zinc-500 whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-4 text-zinc-900 whitespace-nowrap">
                      {log.userName} ({log.userRole})
                    </td>
                    <td className="py-2.5 px-4 font-mono font-medium text-zinc-800 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-4 text-zinc-600 whitespace-nowrap">
                      {log.entityType}
                      {log.entityId ? ` #${log.entityId}` : ''}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-zinc-500 max-w-md truncate">
                      {JSON.stringify(log.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Account Password Change */}
      {tab === 'account' && (
        <form
          onSubmit={handleChangePassword}
          className="bg-white border border-zinc-200 rounded-xl p-6 max-w-lg space-y-4 text-sm"
        >
          <div className="border-b border-zinc-100 pb-3">
            <h2 className="text-base font-semibold text-zinc-900">Account Security</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Signed in as {currentUser.fullName} ({currentUser.email} ·{' '}
              {currentUser.role === 'admin' ? 'Administrator' : 'HR User'})
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">Current Password</label>
            <input
              type="password"
              required
              value={pwForm.current}
              onChange={(e) => setPwForm({ ...pwForm, current: e.target.value })}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              New Password (min 8 characters)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={pwForm.next}
              onChange={(e) => setPwForm({ ...pwForm, next: e.target.value })}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">Confirm New Password</label>
            <input
              type="password"
              required
              minLength={8}
              value={pwForm.confirm}
              onChange={(e) => setPwForm({ ...pwForm, confirm: e.target.value })}
              className="w-full px-3 py-2 border border-zinc-300 rounded-lg"
            />
          </div>
          <button
            type="submit"
            className="px-5 py-2 text-xs font-semibold text-white bg-[#EA580C] hover:bg-[#C2410C] rounded-lg cursor-pointer"
          >
            Update Password
          </button>
        </form>
      )}
    </div>
  );
}
