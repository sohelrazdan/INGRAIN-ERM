import React, { useEffect, useState } from 'react';
import { ArrowLeft, Lock, Mail, ShieldCheck, User } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { HrUser } from '../shared/types';

interface LoginViewProps {
  onLoginSuccess: (user: HrUser) => void;
  onBackToApplication: () => void;
}

export function LoginView({ onLoginSuccess, onBackToApplication }: LoginViewProps) {
  const [checkingSetup, setCheckingSetup] = useState(true);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);

  // Login form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Initial administrator setup state
  const [adminFullName, setAdminFullName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getSetupStatus()
      .then((res) => {
        if (active) setNeedsInitialSetup(res.needsInitialSetup);
      })
      .catch(() => {
        if (active) setNeedsInitialSetup(false);
      })
      .finally(() => {
        if (active) setCheckingSetup(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(email, password);
      onLoginSuccess(res.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleSetupAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (adminPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (adminPassword !== adminConfirmPassword) {
      setError('Password and confirmation do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.setupInitialAdmin({
        fullName: adminFullName.trim(),
        email: adminEmail.trim(),
        password: adminPassword,
      });
      onLoginSuccess(res.user);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to complete initial administrator setup.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F7F8] flex flex-col">
      <header className="sticky top-0 z-30 bg-white border-b border-zinc-200">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackToApplication}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer text-left"
          >
            <div className="w-7 h-7 rounded-md bg-[#EA580C] text-white font-bold text-xs flex items-center justify-center tracking-tight">
              IN
            </div>
            <span className="font-semibold text-sm tracking-tight text-zinc-900">
              INGRAIN <span className="text-zinc-300 mx-1 font-normal">|</span> iResume
            </span>
          </button>

          <button
            type="button"
            onClick={onBackToApplication}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-300 hover:bg-zinc-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Application Form
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md bg-white border border-zinc-200 rounded-2xl p-8 shadow-[0_1px_3px_rgba(0,0,0,0.03)]">
          {checkingSetup ? (
            <div className="py-10 text-center text-sm text-zinc-500">
              Checking HR portal configuration...
            </div>
          ) : needsInitialSetup ? (
            <>
              <div className="mb-6">
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#EA580C] tracking-wide mb-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  INGRAIN Architects · First-Time Setup
                </div>
                <h1 className="text-2xl font-semibold text-zinc-900">
                  Initial Administrator Setup
                </h1>
                <p className="text-sm text-zinc-500 mt-1">
                  Create the primary HR Administrator account for this iResume installation. Additional HR users can be added later in Settings.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mb-5 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleSetupAdminSubmit} className="space-y-4">
                <div>
                  <label htmlFor="setup-name" className="block text-sm font-medium text-zinc-800 mb-1.5">
                    Administrator Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-name"
                      type="text"
                      required
                      minLength={2}
                      value={adminFullName}
                      onChange={(e) => setAdminFullName(e.target.value)}
                      placeholder="Enter full name"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:border-[#EA580C] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="setup-email" className="block text-sm font-medium text-zinc-800 mb-1.5">
                    Work Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-email"
                      type="email"
                      required
                      autoComplete="username"
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      placeholder="name@ingrainarchitects.com"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:border-[#EA580C] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="setup-password" className="block text-sm font-medium text-zinc-800 mb-1.5">
                    Password (min 8 characters)
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-password"
                      type="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Create a strong password"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:border-[#EA580C] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-confirm-password"
                    className="block text-sm font-medium text-zinc-800 mb-1.5"
                  >
                    Confirm Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="setup-confirm-password"
                      type="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={adminConfirmPassword}
                      onChange={(e) => setAdminConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:border-[#EA580C] focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  {loading ? 'Creating Administrator Account...' : 'Create Administrator & Open HR Portal'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="mb-6">
                <p className="text-xs font-medium text-[#EA580C] tracking-wide mb-1.5">
                  INGRAIN Architects
                </p>
                <h1 className="text-2xl font-semibold text-zinc-900">HR Portal Sign In</h1>
                <p className="text-sm text-zinc-500 mt-1">
                  Authorized INGRAIN HR staff and administrators only.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mb-5 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-sm font-medium text-zinc-800 mb-1.5">
                    Work Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-email"
                      type="email"
                      required
                      autoComplete="username"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@ingrainarchitects.com"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:border-[#EA580C] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-sm font-medium text-zinc-800 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-zinc-300 rounded-lg text-zinc-900 focus:border-[#EA580C] focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 bg-[#EA580C] hover:bg-[#C2410C] disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  {loading ? 'Signing in...' : 'Sign In to HR Dashboard'}
                </button>
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

