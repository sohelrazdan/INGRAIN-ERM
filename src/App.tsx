import React, { useEffect, useState } from 'react';
import { LogOut, Menu, X } from 'lucide-react';
import { api, setUnauthorizedHandler } from './lib/api';
import type { HrUser } from './shared/types';
import { AiInsightsView } from './components/AiInsightsView';
import { CandidateFormView } from './components/CandidateFormView';
import { CandidateProfileView } from './components/CandidateProfileView';
import {
  CandidatesView,
  type CandidateFilterState,
} from './components/CandidatesView';
import { DashboardView } from './components/DashboardView';
import { JobPositionsView } from './components/JobPositionsView';
import { LoginView } from './components/LoginView';
import { ReportsView } from './components/ReportsView';
import { SettingsView } from './components/SettingsView';

type NavKey =
  | 'dashboard'
  | 'add-candidate'
  | 'candidates'
  | 'positions'
  | 'ai-insights'
  | 'reports'
  | 'settings'
  | 'profile';

const NAV_ITEMS: { key: Exclude<NavKey, 'profile'>; label: string }[] = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'add-candidate', label: 'Add Candidate' },
  { key: 'candidates', label: 'Candidates' },
  { key: 'positions', label: 'Job Positions' },
  { key: 'ai-insights', label: 'AI Insights' },
  { key: 'reports', label: 'Reports' },
  { key: 'settings', label: 'Settings' },
];

export default function App() {
  const [user, setUser] = useState<HrUser | null>(null);
  const [showHrLogin, setShowHrLogin] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return window.location.pathname === '/hr-login' || params.get('mode') === 'hr-login';
  });

  const [activeView, setActiveView] = useState<NavKey>('dashboard');
  const [selectedCandidateId, setSelectedCandidateId] = useState<number | null>(null);
  const [candidateFilters, setCandidateFilters] = useState<Partial<CandidateFilterState>>({});
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setActiveView('dashboard');
      setSelectedCandidateId(null);
      setShowHrLogin(true);
    });
    api
      .me()
      .then((res) => {
        if (res.user) {
          setUser(res.user);
          setShowHrLogin(false);
        }
      })
      .catch(() => setUser(null));
    return () => setUnauthorizedHandler(null);
  }, []);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setUser(null);
    setShowHrLogin(false);
    setActiveView('dashboard');
    setSelectedCandidateId(null);
    if (window.location.pathname !== '/' || window.location.search) {
      window.history.replaceState({}, '', '/');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openCandidateProfile = (candidateId: number) => {
    setSelectedCandidateId(candidateId);
    setActiveView('profile');
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openFilteredCandidates = (filter: Partial<CandidateFilterState>) => {
    setCandidateFilters(filter);
    setActiveView('candidates');
    setMobileMenuOpen(false);
  };

  if (!user) {
    if (showHrLogin) {
      return (
        <LoginView
          onLoginSuccess={(u) => {
            setUser(u);
            setShowHrLogin(false);
            setActiveView('dashboard');
            if (window.location.pathname !== '/' || window.location.search) {
              window.history.replaceState({}, '', '/');
            }
          }}
          onBackToApplication={() => {
            setShowHrLogin(false);
            if (window.location.pathname !== '/' || window.location.search) {
              window.history.replaceState({}, '', '/');
            }
          }}
        />
      );
    }

    return (
      <CandidateFormView
        mode="public"
        onOpenHrLogin={() => {
          setShowHrLogin(true);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F7F8] flex flex-col">
      {/* Top Enterprise Header */}
      <header className="sticky top-0 z-30 bg-white border-b border-zinc-200">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          {/* Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setActiveView('dashboard');
              setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer text-left"
          >
            <div className="w-7 h-7 rounded-md bg-[#EA580C] text-white font-bold text-xs flex items-center justify-center tracking-tight">
              IN
            </div>
            <span className="font-semibold text-sm tracking-tight text-zinc-900">
              INGRAIN <span className="text-zinc-300 mx-1 font-normal">|</span> RESUME MANAGEMENT
            </span>
          </button>

          {/* Desktop Navigation */}
          <nav
            aria-label="Main navigation"
            className="hidden xl:flex items-center gap-6 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const isCurrent =
                activeView === item.key ||
                (activeView === 'profile' && item.key === 'candidates');
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    if (item.key === 'candidates') setCandidateFilters({});
                    setActiveView(item.key);
                  }}
                  className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isCurrent
                      ? 'border-[#EA580C] text-zinc-900 font-semibold'
                      : 'border-transparent text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Right User Account & Sign Out */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:block text-right leading-tight">
              <div className="text-xs font-semibold text-zinc-900">{user.fullName}</div>
              <div className="text-[11px] text-zinc-500">
                {user.role === 'admin' ? 'Administrator' : 'HR User'}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Logout"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-300 hover:bg-zinc-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="xl:hidden p-2 text-zinc-700 hover:bg-zinc-100 rounded-lg cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Tablet & Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="xl:hidden bg-white border-t border-zinc-200 px-4 py-3 grid grid-cols-2 sm:grid-cols-4 gap-2"
          >
            {NAV_ITEMS.map((item) => {
              const isCurrent =
                activeView === item.key ||
                (activeView === 'profile' && item.key === 'candidates');
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    if (item.key === 'candidates') setCandidateFilters({});
                    setActiveView(item.key);
                    setMobileMenuOpen(false);
                  }}
                  className={`px-3 py-2 text-left text-sm rounded-lg transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-orange-50 text-[#C2410C] font-semibold'
                      : 'text-zinc-700 hover:bg-zinc-50'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        )}
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-7">
        {activeView === 'dashboard' && (
          <DashboardView
            onSelectCandidate={openCandidateProfile}
            onNavigateFilteredCandidates={(f) => openFilteredCandidates(f)}
            onAddCandidate={() => setActiveView('add-candidate')}
          />
        )}

        {activeView === 'add-candidate' && (
          <CandidateFormView
            mode="hr"
            onCandidateCreated={openCandidateProfile}
            onOpenExistingCandidate={openCandidateProfile}
          />
        )}

        {activeView === 'candidates' && (
          <CandidatesView
            initialFilters={candidateFilters}
            onSelectCandidate={openCandidateProfile}
            onAddCandidate={() => setActiveView('add-candidate')}
          />
        )}

        {activeView === 'profile' && selectedCandidateId !== null && (
          <CandidateProfileView
            candidateId={selectedCandidateId}
            currentUser={user}
            onBack={() => setActiveView('candidates')}
          />
        )}

        {activeView === 'positions' && (
          <JobPositionsView
            currentUser={user}
            onViewCandidatesByPosition={(positionId) =>
              openFilteredCandidates({ positionId: String(positionId) })
            }
          />
        )}

        {activeView === 'ai-insights' && (
          <AiInsightsView onSelectCandidate={openCandidateProfile} />
        )}

        {activeView === 'reports' && <ReportsView />}

        {activeView === 'settings' && <SettingsView currentUser={user} />}
      </main>

      {/* Clean Minimal Footer */}
      <footer className="border-t border-zinc-200 bg-white mt-auto">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-zinc-500">
          <span>INGRAIN Architects · Employee Resume Management System (iResume)</span>
          <span>Authorized HR Workspace</span>
        </div>
      </footer>
    </div>
  );
}
