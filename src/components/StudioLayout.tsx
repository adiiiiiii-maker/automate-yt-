import React, { useState } from 'react';
import {
  BarChart3,
  Bell,
  CheckCheck,
  Cpu,
  FileText,
  Film,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Menu,
  Mic,
  Power,
  Search,
  Settings,
  ShieldCheck,
  Tag,
  Tv,
  UploadCloud,
  X,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext';
import { NavModule } from '../types/studio';

interface NavGroup {
  label: string;
  items: { id: NavModule; label: string; icon: React.ComponentType<{ className?: string }> }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Autonomous Engine',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'approval', label: 'Approval Dashboard', icon: ShieldCheck },
      { id: 'workflow', label: 'Autonomous Engine', icon: Cpu },
      { id: 'analytics', label: 'Analytics & Optimizer', icon: BarChart3 },
    ],
  },
  {
    label: 'Studio Agents',
    items: [
      { id: 'research', label: 'Content Research', icon: Search },
      { id: 'script', label: 'Script Generator', icon: FileText },
      { id: 'voice', label: 'Voice Generator', icon: Mic },
      { id: 'video', label: 'Video Creator', icon: Film },
      { id: 'thumbnail', label: 'Thumbnail Studio', icon: ImageIcon },
      { id: 'seo', label: 'SEO Studio', icon: Tag },
    ],
  },
  {
    label: 'Channel & Distribution',
    items: [
      { id: 'channel', label: 'Channel Manager', icon: Tv },
      { id: 'publishing', label: 'Video Publishing', icon: UploadCloud },
    ],
  },
  {
    label: 'Workspace',
    items: [{ id: 'settings', label: 'Settings', icon: Settings }],
  },
];

const MODULE_LABELS: Record<NavModule, string> = {
  dashboard: 'Dashboard',
  approval: 'Approval Dashboard',
  analytics: 'Analytics & Optimizer',
  research: 'Research Agent',
  script: 'Script Agent',
  voice: 'Voice Agent',
  video: 'Video & Editing Agent',
  thumbnail: 'Thumbnail Agent',
  seo: 'SEO Agent',
  workflow: 'Autonomous AI Engine',
  publishing: 'Publishing Agent',
  channel: 'YouTube Channel Manager',
  settings: 'Settings',
};

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function StudioLayout({ children }: { children: React.ReactNode }) {
  const {
    activeModule,
    setActiveModule,
    user,
    authLoading,
    loginWithGoogle,
    logout,
    ytChannel,
    ytNeedsReconnect,
    autoConfig,
    pendingApprovalCount,
    toggleMasterAutomation,
    notifications,
    unreadCount,
    markAllNotificationsRead,
    toast,
  } = useStudio();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [togglingMaster, setTogglingMaster] = useState(false);

  const selectModule = (id: NavModule) => {
    setActiveModule(id);
    setMobileMenuOpen(false);
  };

  const handleToggleMaster = async () => {
    setTogglingMaster(true);
    try {
      await toggleMasterAutomation(!(autoConfig?.enabled ?? false));
    } finally {
      setTogglingMaster(false);
    }
  };

  const isAutomationOn = Boolean(autoConfig?.enabled);

  return (
    <div className="min-h-screen bg-[#0A0B0E] text-[#F4F5F7] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 border-r border-white/[0.08] bg-[#0D0F14] sticky top-0 h-screen">
        <div className="h-14 px-5 flex items-center border-b border-white/[0.08]">
          <button
            onClick={() => selectModule('dashboard')}
            className="flex items-center gap-2.5 text-left focus-visible:outline-none"
          >
            <div className="w-7 h-7 rounded-md bg-[#E11D48] flex items-center justify-center font-display font-bold text-xs text-white shrink-0">
              NX
            </div>
            <span className="font-display font-bold text-[15px] tracking-tight text-white whitespace-nowrap">
              NEXORA Studio
            </span>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="px-2.5 mb-1.5 text-[11px] font-medium text-zinc-500">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.id;
                  const showBadge = item.id === 'approval' && pendingApprovalCount > 0;
                  return (
                    <button
                      key={item.id}
                      onClick={() => selectModule(item.id)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-white/[0.08] text-white'
                          : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#E11D48]' : 'text-zinc-500'}`} />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {showBadge && (
                        <span className="px-1.5 py-0.5 rounded bg-[#E11D48] text-[10px] font-mono font-semibold text-white tabular-nums shrink-0">
                          {pendingApprovalCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-white/[0.08]">
          {user ? (
            <div className="flex items-center justify-between gap-2 px-2 py-1.5">
              <div className="flex items-center gap-2.5 min-w-0">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Account'}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-full object-cover border border-white/10 shrink-0"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-full bg-zinc-800 flex items-center justify-center text-xs font-semibold text-zinc-200 shrink-0">
                    {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-medium text-zinc-100 truncate">
                    {user.displayName || 'Creator'}
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">{user.email}</div>
                </div>
              </div>
              <button
                onClick={() => void logout()}
                title="Sign out"
                className="p-1.5 text-zinc-400 hover:text-white rounded-md hover:bg-white/[0.06] transition-colors shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => void loginWithGoogle()}
              disabled={authLoading}
              className="gsi-material-button w-full"
            >
              <GoogleIcon />
              <span>{authLoading ? 'Signing in...' : 'Sign in with Google'}</span>
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#0D0F14] border-r border-white/[0.08] flex flex-col h-full z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-white/[0.08]">
              <span className="font-display font-bold text-[15px] text-white">NEXORA Studio</span>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 text-zinc-400 hover:text-white rounded-lg"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
              {NAV_GROUPS.map((group) => (
                <div key={group.label}>
                  <div className="px-2.5 mb-1.5 text-[11px] font-medium text-zinc-500">
                    {group.label}
                  </div>
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = activeModule === item.id;
                      const showBadge = item.id === 'approval' && pendingApprovalCount > 0;
                      return (
                        <button
                          key={item.id}
                          onClick={() => selectModule(item.id)}
                          className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-white/[0.08] text-white'
                              : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5">
                            <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#E11D48]' : 'text-zinc-500'}`} />
                            <span>{item.label}</span>
                          </span>
                          {showBadge && (
                            <span className="px-1.5 py-0.5 rounded bg-[#E11D48] text-[10px] font-mono font-semibold text-white tabular-nums">
                              {pendingApprovalCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 sticky top-0 z-30 bg-[#0A0B0E]/90 backdrop-blur-md border-b border-white/[0.08] px-4 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-zinc-400 hover:text-white rounded-lg"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-zinc-500 hidden sm:inline whitespace-nowrap">NEXORA</span>
              <span className="text-zinc-600 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-[15px] text-white truncate">
                {MODULE_LABELS[activeModule]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Master AUTOMATION ON/OFF Switch */}
            {user && (
              <button
                onClick={() => void handleToggleMaster()}
                disabled={togglingMaster}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isAutomationOn
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25'
                    : 'bg-[#13161E] border-white/[0.08] text-zinc-300 hover:text-white hover:border-white/[0.16]'
                }`}
                title="Toggle Autonomous AI Pipeline Scheduler"
              >
                <Power className="w-3.5 h-3.5 shrink-0" />
                <span>{isAutomationOn ? 'Automation ON' : 'Automation OFF'}</span>
              </button>
            )}

            {/* Notifications Drawer Trigger */}
            {user && (
              <div className="relative">
                <button
                  onClick={() => setNotifOpen((prev) => !prev)}
                  className="relative p-2 rounded-lg bg-[#13161E] border border-white/[0.08] hover:border-white/[0.18] text-zinc-300 hover:text-white transition-colors"
                  aria-label="Engine notifications"
                >
                  <Bell className="w-3.5 h-3.5" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded bg-[#E11D48] text-[10px] font-mono font-semibold text-white flex items-center justify-center tabular-nums">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setNotifOpen(false)}
                    />
                    <div className="absolute right-0 mt-2 w-80 sm:w-96 z-50 bg-[#111318] border border-white/[0.12] rounded-xl shadow-2xl overflow-hidden">
                      <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
                        <span className="text-xs font-display font-semibold text-white">
                          Autonomous Notifications
                        </span>
                        {unreadCount > 0 && (
                          <button
                            onClick={() => void markAllNotificationsRead()}
                            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white whitespace-nowrap"
                          >
                            <CheckCheck className="w-3.5 h-3.5" />
                            Mark all read
                          </button>
                        )}
                      </div>
                      <div className="max-h-80 overflow-y-auto divide-y divide-white/[0.06]">
                        {notifications.length === 0 ? (
                          <div className="p-6 text-center text-xs text-zinc-500">
                            No autonomous job notifications yet.
                          </div>
                        ) : (
                          notifications.slice(0, 15).map((n) => (
                            <div
                              key={n.id}
                              onClick={() => {
                                if (!n.read) void markAllNotificationsRead(n.id);
                                const isApprovalNotice = /approval|ready/i.test(n.title);
                                setActiveModule(isApprovalNotice ? 'approval' : 'workflow');
                                setNotifOpen(false);
                              }}
                              className={`px-4 py-3 cursor-pointer hover:bg-white/[0.03] space-y-1 ${
                                n.read ? 'opacity-65' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`text-xs font-medium truncate ${
                                    n.severity === 'error'
                                      ? 'text-rose-400'
                                      : n.severity === 'warning'
                                      ? 'text-amber-300'
                                      : n.severity === 'success'
                                      ? 'text-emerald-400'
                                      : 'text-zinc-200'
                                  }`}
                                >
                                  {n.title}
                                </span>
                                <span className="text-[10px] font-mono text-zinc-500 shrink-0 tabular-nums">
                                  {new Date(n.createdAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                              <p className="text-[11px] text-zinc-400 leading-relaxed line-clamp-2">
                                {n.message}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Connected YouTube Channel Button */}
            {ytChannel ? (
              <button
                onClick={() => setActiveModule('channel')}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#13161E] border border-white/[0.08] hover:border-white/[0.16] text-xs text-zinc-200 transition-colors whitespace-nowrap shrink-0"
              >
                <Tv className="w-3.5 h-3.5 text-[#E11D48] shrink-0" />
                <span className="max-w-[130px] truncate">{ytChannel.title}</span>
              </button>
            ) : (
              <button
                onClick={() => setActiveModule('channel')}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  ytNeedsReconnect
                    ? 'bg-amber-950/40 border-amber-500/35 text-amber-300 hover:bg-amber-950/60'
                    : 'bg-[#13161E] border-white/[0.08] hover:border-white/[0.18] text-zinc-300 hover:text-white'
                }`}
              >
                {ytNeedsReconnect ? 'Reconnect YouTube' : 'Connect YouTube'}
              </button>
            )}

            {!user && (
              <button
                onClick={() => void loginWithGoogle()}
                disabled={authLoading}
                className="px-3.5 py-1.5 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm bg-[#151821] border border-white/[0.14] rounded-lg px-4 py-3 shadow-2xl flex items-start gap-3">
          <div
            className={`text-xs font-semibold shrink-0 mt-0.5 ${
              toast.type === 'error'
                ? 'text-rose-400'
                : toast.type === 'success'
                ? 'text-emerald-400'
                : 'text-sky-400'
            }`}
          >
            {toast.type === 'error' ? 'Error' : toast.type === 'success' ? 'Done' : 'Info'}
          </div>
          <p className="text-xs text-zinc-200 leading-relaxed">{toast.message}</p>
        </div>
      )}
    </div>
  );
}
