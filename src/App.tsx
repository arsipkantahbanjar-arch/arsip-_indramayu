import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowRight,
  BarChart3,
  Bell,
  BellRing,
  Check,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  X,
} from 'lucide-react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { AdminSystemView } from './components/AdminSystemView.tsx';
import { ArchiveAndLogAdminView } from './components/ArchiveAndLogAdminView.tsx';
import { ArchivesView } from './components/ArchivesView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { LoanBuilderModal } from './components/LoanBuilderModal.tsx';
import { LoansView } from './components/LoansView.tsx';
import { LoginView } from './components/LoginView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { ReturnsView } from './components/ReturnsView.tsx';
import {
  formatDateTimeId,
  RoleLabel,
  ToastContainer,
  ToastMessage,
} from './components/StatusText.tsx';
import {
  PrimaryButton,
  SiparLogo,
  UserAvatar,
  type OfficeIdentity,
} from './components/ui/SiparUI.tsx';
import { UsersAdminView } from './components/UsersAdminView.tsx';
import { apiFetch } from './lib/api.ts';
import { auth, clearGmailAccessToken } from './lib/firebase.ts';
import {
  ensureBaseSeed,
  getOfficeSettings,
  getUserProfile,
  invalidateArchiveCatalogCache,
  resolveOrCreateGoogleUser,
  subscribeNotifications,
  subscribeOfficerPendingAlerts,
  type OfficerPendingAlert,
} from './lib/firestoreService.ts';
import type {
  ArchiveItem,
  AuthUser,
  DashboardStats,
  LoanRequest,
  NotificationItem,
} from './types/sipar.ts';

function getVerifyTokenFromUrl(): string | null {
  const m = window.location.pathname.match(/^\/verify\/([^/]+)$/);
  return m ? decodeURIComponent(m[1]) : null;
}

function normalizeNotifEntity(entity?: string | null): string {
  if (!entity) return '';
  if (
    entity === 'LOAN_REQUEST' ||
    entity === 'loan_request' ||
    entity === 'loan_requests'
  ) {
    return 'loan_requests';
  }
  if (
    entity === 'RETURN_TRANSACTION' ||
    entity === 'return_transaction' ||
    entity === 'return_transactions'
  ) {
    return 'return_transactions';
  }
  return entity;
}

function loadDismissedPendingIds(uid: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`sipar_read_pending_${uid}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveDismissedPendingIds(uid: string, ids: Set<string>) {
  try {
    window.localStorage.setItem(
      `sipar_read_pending_${uid}`,
      JSON.stringify(Array.from(ids).slice(-100))
    );
  } catch {
    // ignore storage error
  }
}

interface SidebarSubItem {
  id: string;
  label: string;
  tab: string;
  filter?: string;
  category?: string;
  visible: boolean;
}

interface SidebarGroup {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  tab?: string;
  visible: boolean;
  children?: SidebarSubItem[];
}

export default function App() {
  const [verifyToken, setVerifyToken] = useState<string | null>(() =>
    getVerifyTokenFromUrl()
  );
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [loanFilter, setLoanFilter] = useState('ALL');
  const [archiveCategoryFilter, setArchiveCategoryFilter] = useState('ALL');
  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(null);

  const [officeIdentity, setOfficeIdentity] = useState<OfficeIdentity>({
    officeName: 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU',
    ministryName: 'Manajemen Arsip Indramayu Sinergis',
    officeAddress: '',
  });

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const [notifOpen, setNotifOpen] = useState(false);
  const [firestoreNotifications, setFirestoreNotifications] = useState<NotificationItem[]>(
    []
  );
  const [pendingAlerts, setPendingAlerts] = useState<OfficerPendingAlert[]>([]);
  const [dismissedPendingIds, setDismissedPendingIds] = useState<Set<string>>(new Set());

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const statsRef = useRef<DashboardStats | null>(null);

  // Loan Builder Modal state
  const [loanModalOpen, setLoanModalOpen] = useState(false);
  const [borrowInitialArchive, setBorrowInitialArchive] = useState<ArchiveItem | null>(
    null
  );
  const [editingDraft, setEditingDraft] = useState<LoanRequest | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const seenRealtimeIdsRef = useRef<Set<string>>(new Set());
  const notifInitializedRef = useRef(false);
  const seenPendingIdsRef = useRef<Set<string>>(new Set());
  const pendingInitializedRef = useRef(false);
  const firestoreEntityKeysRef = useRef<Set<string>>(new Set());

  const notify = useCallback(
    (type: 'success' | 'error' | 'info', text: string) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, type, text }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5000);
    },
    []
  );

  const loadOfficeIdentity = useCallback(async () => {
    if (!auth.currentUser) return;
    try {
      const s = await getOfficeSettings();
      setOfficeIdentity({
        officeName: s.officeName,
        ministryName: s.ministryName,
        officeAddress: s.officeAddress,
      });
    } catch {
      // ignore if settings not readable yet
    }
  }, []);

  // Listen to Firebase Auth state for automatic session restoration across reloads
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        clearGmailAccessToken();
        seenRealtimeIdsRef.current.clear();
        notifInitializedRef.current = false;
        seenPendingIdsRef.current.clear();
        pendingInitializedRef.current = false;
        firestoreEntityKeysRef.current.clear();
        statsRef.current = null;
        setStats(null);
        setFirestoreNotifications([]);
        setPendingAlerts([]);
        setDismissedPendingIds(new Set());
        setUser(null);
        setAuthReady(true);
        return;
      }

      try {
        let profile = await getUserProfile(fbUser.uid);
        if (!profile && fbUser.emailVerified) {
          const resolved = await resolveOrCreateGoogleUser(fbUser);
          if (resolved.status === 'OK') {
            profile = resolved.user;
          }
        }
        if (profile && !profile.isActive) {
          await signOut(auth);
          setUser(null);
          notify('error', 'Akun Anda telah dinonaktifkan oleh Admin Kantor.');
        } else {
          setUser(profile);
        }
      } catch (err: any) {
        notify('error', err?.message || 'Gagal memuat profil pengguna.');
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, [notify]);

  // Seed default archive categories & load office identity once authenticated
  useEffect(() => {
    if (!user) return;
    ensureBaseSeed(user)
      .then(() => loadOfficeIdentity())
      .catch(() => loadOfficeIdentity());
  }, [user, loadOfficeIdentity]);

  const fetchDashboardStats = useCallback(async () => {
    if (!user) return;
    setStatsLoading(true);
    try {
      const sRes = await apiFetch<DashboardStats>('/api/dashboard/stats');
      statsRef.current = sRes;
      setStats(sRes);
    } catch {
      // ignore background error
    } finally {
      setStatsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    if (activeTab === 'dashboard' || !statsRef.current) {
      fetchDashboardStats();
    }
  }, [user, activeTab, refreshSignal, fetchDashboardStats]);

  // Real-time Firestore listener for live borrow & return notifications
  const userId = user?.id ?? null;
  const userRoleCode = user?.roleCode ?? null;
  const isOfficerUser =
    userRoleCode === 'ADMIN_KANTOR' || userRoleCode === 'PETUGAS_ARSIP';

  useEffect(() => {
    if (!userId) return;

    notifInitializedRef.current = false;
    seenRealtimeIdsRef.current.clear();
    firestoreEntityKeysRef.current.clear();
    setDismissedPendingIds(loadDismissedPendingIds(userId));

    const unsubscribe = subscribeNotifications(userId, (items) => {
      const nextKeys = new Set<string>();
      for (const item of items) {
        if (item.relatedId) {
          nextKeys.add(`${normalizeNotifEntity(item.relatedEntity)}:${item.relatedId}`);
        }
      }
      firestoreEntityKeysRef.current = nextKeys;
      setFirestoreNotifications(items);

      if (!notifInitializedRef.current) {
        notifInitializedRef.current = true;
        for (const item of items) {
          seenRealtimeIdsRef.current.add(item.id);
        }
        return;
      }

      let hasNewNotification = false;
      for (const incoming of items) {
        if (!seenRealtimeIdsRef.current.has(incoming.id)) {
          seenRealtimeIdsRef.current.add(incoming.id);
          if (!incoming.isRead) {
            hasNewNotification = true;
            const toastKind: 'success' | 'error' | 'info' =
              incoming.type === 'SUCCESS'
                ? 'success'
                : incoming.type === 'WARNING' || incoming.type === 'ERROR'
                  ? 'error'
                  : 'info';
            notify(toastKind, `${incoming.title}: ${incoming.message}`);
          }
        }
      }

      if (hasNewNotification) {
        invalidateArchiveCatalogCache();
        setRefreshSignal((s) => s + 1);
      }
    });

    return () => {
      unsubscribe();
    };
  }, [userId, notify]);

  // Live fallback listener for officers: ensures pending approvals & returns always appear in notifications
  useEffect(() => {
    if (!userId || !isOfficerUser) {
      setPendingAlerts([]);
      seenPendingIdsRef.current.clear();
      pendingInitializedRef.current = false;
      return;
    }

    pendingInitializedRef.current = false;
    seenPendingIdsRef.current.clear();

    const unsubscribe = subscribeOfficerPendingAlerts((alerts) => {
      setPendingAlerts(alerts);

      if (!pendingInitializedRef.current) {
        pendingInitializedRef.current = true;
        for (const alert of alerts) {
          seenPendingIdsRef.current.add(alert.id);
        }
        return;
      }

      let hasNewAlert = false;
      for (const incoming of alerts) {
        if (!seenPendingIdsRef.current.has(incoming.id)) {
          seenPendingIdsRef.current.add(incoming.id);
          hasNewAlert = true;
          const entityKey = `${normalizeNotifEntity(incoming.relatedEntity)}:${incoming.relatedId}`;
          if (!firestoreEntityKeysRef.current.has(entityKey)) {
            notify('info', `${incoming.title}: ${incoming.message}`);
          }
        }
      }

      if (hasNewAlert) {
        invalidateArchiveCatalogCache();
        setRefreshSignal((s) => s + 1);
      }
    });

    return () => {
      unsubscribe();
    };
  }, [userId, isOfficerUser, notify]);

  const notifications = useMemo<NotificationItem[]>(() => {
    const existingKeys = new Set<string>();
    for (const item of firestoreNotifications) {
      if (item.relatedId) {
        existingKeys.add(`${normalizeNotifEntity(item.relatedEntity)}:${item.relatedId}`);
      }
    }

    const fallbackItems: NotificationItem[] = [];
    for (const alert of pendingAlerts) {
      const entityKey = `${normalizeNotifEntity(alert.relatedEntity)}:${alert.relatedId}`;
      if (existingKeys.has(entityKey)) continue;
      fallbackItems.push({
        id: alert.id,
        title: alert.title,
        message: alert.message,
        type: alert.type,
        isRead: dismissedPendingIds.has(alert.id),
        relatedEntity: alert.relatedEntity,
        relatedId: alert.relatedId,
        createdAt: alert.createdAt,
      });
    }

    return [...firestoreNotifications, ...fallbackItems].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
  }, [firestoreNotifications, pendingAlerts, dismissedPendingIds]);

  async function handleLogout() {
    seenRealtimeIdsRef.current.clear();
    notifInitializedRef.current = false;
    seenPendingIdsRef.current.clear();
    pendingInitializedRef.current = false;
    firestoreEntityKeysRef.current.clear();
    statsRef.current = null;
    setStats(null);
    setFirestoreNotifications([]);
    setPendingAlerts([]);
    setDismissedPendingIds(new Set());
    await signOut(auth).catch(() => {});
    setUser(null);
    setOpenGroups({});
    setActiveTab('dashboard');
  }

  async function markNotificationsRead() {
    if (userId && pendingAlerts.length > 0) {
      setDismissedPendingIds((prev) => {
        const next = new Set(prev);
        for (const alert of pendingAlerts) {
          next.add(alert.id);
        }
        saveDismissedPendingIds(userId, next);
        return next;
      });
    }
    setFirestoreNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    try {
      await apiFetch('/api/dashboard/notifications/all/read', { method: 'PATCH' });
    } catch {
      // ignore
    }
  }

  async function markSingleNotificationRead(id: string) {
    if (id.startsWith('pending_loan_') || id.startsWith('pending_ret_')) {
      if (userId) {
        setDismissedPendingIds((prev) => {
          const next = new Set(prev);
          next.add(id);
          saveDismissedPendingIds(userId, next);
          return next;
        });
      }
      return;
    }

    setFirestoreNotifications((prev) =>
      prev.map((n) => (n.id === id ? { ...n, isRead: true } : n))
    );
    try {
      await apiFetch(`/api/dashboard/notifications/${encodeURIComponent(id)}/read`, {
        method: 'PATCH',
      });
    } catch {
      // ignore
    }
  }

  if (!authReady && !verifyToken) {
    return (
      <div className="min-h-screen bg-[#F3F6F6] flex flex-col items-center justify-center gap-3.5">
        <SiparLogo size="lg" />
        <p className="text-[13px] font-bold text-[#2B4358]">Memuat sesi ARSIP MANIS...</p>
      </div>
    );
  }

  if (verifyToken || !user) {
    return (
      <>
        <LoginView
          verifyToken={verifyToken}
          officeIdentity={officeIdentity}
          onExitVerify={() => {
            window.history.pushState({}, '', '/');
            setVerifyToken(null);
          }}
          onLoginSuccess={(loggedInUser) => {
            setUser(loggedInUser);
            setOpenGroups({});
            setActiveTab('dashboard');
          }}
        />
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const isOfficer =
    user.roleCode === 'ADMIN_KANTOR' || user.roleCode === 'PETUGAS_ARSIP';
  const isAdmin = user.roleCode === 'ADMIN_KANTOR';
  const unreadNotifications = notifications.filter((n) => !n.isRead);
  const unreadCount = unreadNotifications.length;

  function handleOpenNotification(n: NotificationItem) {
    if (!n.isRead) {
      markSingleNotificationRead(n.id);
    }
    setNotifOpen(false);
    if (n.relatedEntity === 'return_transactions') {
      setActiveTab(isOfficer ? 'returns' : 'loans');
      return;
    }
    if (
      n.relatedId &&
      (n.relatedEntity === 'loan_requests' ||
        n.relatedEntity === 'LOAN_REQUEST' ||
        n.relatedEntity === 'loan_request')
    ) {
      setSelectedLoanId(n.relatedId);
      setActiveTab('loans');
      return;
    }
    setActiveTab('loans');
  }

  const sidebarGroups: SidebarGroup[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: LayoutDashboard,
      tab: 'dashboard',
      visible: true,
    },
    {
      id: 'archives',
      label: 'Arsip Pertanahan',
      icon: Archive,
      tab: 'archives',
      visible: true,
    },
    {
      id: 'grp-loans',
      label: 'Peminjaman Arsip',
      icon: FileText,
      visible: true,
      children: [
        {
          id: 'loan-all',
          label: 'Daftar Peminjaman',
          tab: 'loans',
          filter: 'ALL',
          visible: true,
        },
        {
          id: 'loan-new',
          label: 'Ajukan Peminjaman',
          tab: 'loan-new',
          visible: true,
        },
        {
          id: 'loan-returns',
          label: 'Pengembalian Arsip',
          tab: 'returns',
          visible: isOfficer,
        },
      ],
    },
    {
      id: 'grp-reports',
      label: 'Laporan & Audit',
      icon: BarChart3,
      visible: isOfficer,
      children: [
        {
          id: 'rep-main',
          label: 'Laporan & Statistik',
          tab: 'reports',
          visible: isOfficer,
        },
        {
          id: 'rep-audit',
          label: 'Audit Trail',
          tab: 'audit',
          visible: isAdmin,
        },
      ],
    },
    {
      id: 'grp-system',
      label: 'Pengaturan & Akun',
      icon: Settings,
      visible: true,
      children: [
        {
          id: 'sys-users',
          label: 'Manajemen Pengguna',
          tab: 'users',
          visible: isAdmin,
        },
        {
          id: 'sys-archive-log',
          label: 'Manajemen Arsip dan Log',
          tab: 'archive-log',
          visible: isAdmin,
        },
        {
          id: 'sys-settings',
          label: 'Pengaturan & Backup',
          tab: 'settings',
          visible: isAdmin,
        },
        {
          id: 'sys-profile',
          label: 'Profil Akun',
          tab: 'profile',
          visible: true,
        },
      ],
    },
  ].filter((g) => g.visible);

  const TAB_TITLES: Record<string, string> = {
    dashboard: 'Dashboard',
    archives: isOfficer ? 'Database Arsip' : 'Katalog Arsip',
    loans: 'Peminjaman Arsip',
    returns: 'Pengembalian Arsip',
    reports: 'Laporan & Statistik',
    users: 'Manajemen Pengguna',
    'archive-log': 'Manajemen Arsip dan Log',
    audit: 'Audit Trail',
    settings: 'Pengaturan & Backup',
    profile: 'Profil Akun',
  };
  const activeTitle = TAB_TITLES[activeTab] || 'Dashboard';

  function handleNavigate(tab: string, filter?: string, category?: string) {
    if (tab === 'loan-new') {
      setBorrowInitialArchive(null);
      setEditingDraft(null);
      setLoanModalOpen(true);
      setMobileMenuOpen(false);
      return;
    }
    if (tab === 'archives') {
      setArchiveCategoryFilter(category || 'ALL');
    }
    if (tab === 'loans') {
      setLoanFilter(filter || 'ALL');
    } else if (filter) {
      setLoanFilter(filter);
    }
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  function isSubItemActive(sub: SidebarSubItem): boolean {
    if (sub.tab !== activeTab) return false;
    if (sub.tab === 'archives') {
      return archiveCategoryFilter === (sub.category || 'ALL');
    }
    if (sub.tab === 'loans') {
      return loanFilter === (sub.filter || 'ALL');
    }
    return true;
  }

  function isGroupActive(grp: SidebarGroup): boolean {
    if (grp.tab && grp.tab === activeTab) return true;
    return Boolean(
      grp.children?.some((c) => c.visible && c.tab === activeTab)
    );
  }

  function toggleGroup(groupId: string) {
    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      setOpenGroups((prev) => ({ ...prev, [groupId]: true }));
      return;
    }
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }

  function renderSidebarGroups(isMobile = false) {
    const collapsed = !isMobile && sidebarCollapsed;
    return sidebarGroups.map((grp) => {
      const Icon = grp.icon;
      const visibleChildren = (grp.children || []).filter((c) => c.visible);
      const hasChildren = visibleChildren.length > 0;
      const groupOpen = Boolean(openGroups[grp.id]);
      const groupActive = isGroupActive(grp);

      if (!hasChildren && grp.tab) {
        return (
          <button
            key={grp.id}
            type="button"
            title={collapsed ? grp.label : undefined}
            onClick={() => handleNavigate(grp.tab!)}
            className={`w-full flex items-center transition-all duration-150 text-[13px] rounded-[10px] cursor-pointer ${
              collapsed
                ? `justify-center py-2.5 px-2 ${
                    groupActive
                      ? 'bg-[#3B8290] text-white font-bold shadow-[0_4px_12px_rgba(40,104,121,0.35)]'
                      : 'text-[#DCE6EC] hover:bg-[#354F67] hover:text-white'
                  }`
                : `gap-3 py-2.5 px-3 ${
                    groupActive
                      ? 'bg-[#3B8290] text-white font-bold shadow-[0_4px_12px_rgba(40,104,121,0.35)]'
                      : 'text-[#DCE6EC] font-normal hover:bg-[#354F67] hover:text-white'
                  }`
            }`}
          >
            <Icon className="w-[17px] h-[17px] shrink-0" />
            {!collapsed && <span className="truncate text-left">{grp.label}</span>}
          </button>
        );
      }

      return (
        <div key={grp.id} className="space-y-1">
          <button
            type="button"
            title={collapsed ? grp.label : undefined}
            onClick={() => toggleGroup(grp.id)}
            className={`w-full flex items-center transition-all duration-150 text-[13px] rounded-[10px] cursor-pointer ${
              collapsed
                ? `justify-center py-2.5 px-2 ${
                    groupActive
                      ? 'bg-[#3C6177] text-white font-bold'
                      : 'text-[#DCE6EC] hover:bg-[#354F67] hover:text-white'
                  }`
                : `justify-between gap-2 py-2.5 px-3 ${
                    groupActive
                      ? 'bg-[#3C6177] text-white font-bold'
                      : 'text-[#DCE6EC] font-normal hover:bg-[#354F67] hover:text-white'
                  }`
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Icon className="w-[17px] h-[17px] shrink-0" />
              {!collapsed && <span className="truncate text-left">{grp.label}</span>}
            </span>
            {!collapsed &&
              (groupOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-white/75 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-white/75 shrink-0" />
              ))}
          </button>

          {!collapsed && groupOpen && (
            <div className="ml-4 pl-3 border-l border-white/15 space-y-1 py-0.5">
              {visibleChildren.map((sub) => {
                const subActive = isSubItemActive(sub);
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() =>
                      handleNavigate(sub.tab, sub.filter, sub.category)
                    }
                    className={`w-full flex items-center gap-2 py-2 px-3 text-[12.5px] rounded-[9px] transition-all duration-150 cursor-pointer ${
                      subActive
                        ? 'bg-[#3B8290] text-white font-bold shadow-[0_3px_10px_rgba(40,104,121,0.3)]'
                        : 'text-[#C6D5DF] hover:text-white hover:bg-[#354F67]'
                    }`}
                  >
                    <span className="truncate text-left">{sub.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      );
    });
  }

  return (
    <div className="min-h-screen bg-[#F3F6F6] text-[#344454] flex">
      {/* Desktop Vertical Sidebar (KKP ATR/BPN Deep Navy #2B4358) */}
      <aside
        className={`hidden lg:flex lg:flex-col shrink-0 bg-[#2B4358] text-white transition-all duration-200 no-print sticky top-0 h-screen shadow-[4px_0_20px_rgba(43,67,88,0.09)] ${
          sidebarCollapsed ? 'w-[70px]' : 'w-[244px]'
        }`}
      >
        {/* Top Brand Bar */}
        <div className="h-14 px-3.5 flex items-center justify-between bg-[#253B4E]">
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <SiparLogo size="sm" light />
              <div className="min-w-0">
                <div className="text-[13px] font-bold text-white leading-tight tracking-wide truncate">
                  ARSIP MANIS
                </div>
                <div className="text-[10.5px] text-[#9DC5C8] leading-tight truncate">
                  Indramayu Sinergis
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            title={sidebarCollapsed ? 'Perluas Sidebar' : 'Ciutkan Sidebar'}
            className="p-1.5 rounded-[8px] text-white/80 hover:text-white hover:bg-[#354F67] transition-colors cursor-pointer mx-auto lg:mx-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {/* User Identity Box */}
        <div className="px-3.5 py-3.5">
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => handleNavigate('profile')}
              title={user.fullName}
              className="w-full flex justify-center cursor-pointer"
            >
              <UserAvatar
                fullName={user.fullName}
                photoUrl={user.photoUrl}
                className="w-9 h-9 bg-[#354F67] text-white text-xs border border-white/15"
              />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleNavigate('profile')}
              className="w-full flex items-center gap-2.5 text-left bg-[#354F67]/55 hover:bg-[#354F67] p-2.5 rounded-[12px] transition-colors cursor-pointer"
            >
              <UserAvatar
                fullName={user.fullName}
                photoUrl={user.photoUrl}
                className="w-9 h-9 bg-[#3C6177] text-white text-xs border border-white/15"
              />
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-bold text-white truncate">
                  {user.fullName}
                </div>
                <div className="text-[11px] text-[#B8D0D8] truncate">
                  <RoleLabel roleCode={user.roleCode} />
                </div>
              </div>
            </button>
          )}
        </div>

        {/* Scrollable Nested Navigation */}
        <nav className="flex-1 px-3 py-1 overflow-y-auto space-y-1.5">
          {renderSidebarGroups(false)}
        </nav>

        {/* Bottom Logout */}
        <div className="p-3 bg-[#253B4E]/60">
          <button
            type="button"
            title={sidebarCollapsed ? 'Keluar' : undefined}
            onClick={handleLogout}
            className="w-full py-2 px-3 rounded-[10px] bg-[#354F67] text-white hover:bg-[#3B8290] flex items-center justify-center gap-2 text-[12.5px] font-bold transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!sidebarCollapsed && <span>Keluar</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-[#2B4358]/50 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-[#2B4358] text-white h-full flex flex-col z-10 shadow-2xl">
            <div className="px-4 py-3.5 bg-[#253B4E] flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <SiparLogo size="sm" light />
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-white truncate">ARSIP MANIS</div>
                  <div className="text-[10.5px] text-[#9DC5C8] truncate">
                    Manajemen Arsip Indramayu Sinergis
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-[8px] text-white/80 hover:text-white hover:bg-[#354F67]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 py-3">
              <button
                type="button"
                onClick={() => handleNavigate('profile')}
                className="w-full flex items-center gap-2.5 text-left bg-[#354F67]/60 p-2.5 rounded-[12px]"
              >
                <UserAvatar
                  fullName={user.fullName}
                  photoUrl={user.photoUrl}
                  className="w-9 h-9 bg-[#3C6177] text-white text-xs border border-white/15"
                />
                <div className="min-w-0">
                  <div className="font-bold text-[12.5px] text-white truncate">
                    {user.fullName}
                  </div>
                  <div className="text-[11px] text-[#B8D0D8]">
                    <RoleLabel roleCode={user.roleCode} />
                  </div>
                </div>
              </button>
            </div>

            <nav className="flex-1 px-3 py-1 space-y-1.5 overflow-y-auto">
              {renderSidebarGroups(true)}
            </nav>

            <div className="p-3 bg-[#253B4E]/60">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full py-2.5 px-3 rounded-[10px] bg-[#354F67] text-[12.5px] font-bold text-white hover:bg-[#3B8290] flex items-center justify-center gap-2 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Right Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {/* Clean Modern Topbar */}
        <header className="sticky top-0 z-20 h-14 sipar-glass-header px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-[9px] border border-[#E1E8E8] bg-white text-[#344454] hover:bg-[#F3F6F6] transition-colors"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-[12px] font-bold text-[#3B8290] whitespace-nowrap hidden sm:inline">
                ARSIP MANIS
              </span>
              <span className="text-[#CBD6D8] hidden sm:inline">/</span>
              <h1 className="text-[18px] sm:text-[19px] font-bold text-[#2B4358] truncate tracking-tight">
                {activeTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PrimaryButton
              type="button"
              onClick={() => handleNavigate('loan-new')}
              className="hidden sm:inline-flex"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Ajukan Peminjaman
            </PrimaryButton>

            {/* Notifications Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                className="p-2 rounded-[10px] border border-[#E1E8E8] bg-white text-[#344454] hover:bg-[#F3F6F6] shadow-[2px_2px_8px_rgba(43,67,88,0.05)] transition-all relative cursor-pointer"
                aria-label="Notifikasi"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 text-[10px] tabular-nums font-bold bg-[#3B8290] text-white rounded-full flex items-center justify-center shadow-sm">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2.5 w-[340px] max-w-[calc(100vw-2rem)] bg-white border border-[#E1E8E8] rounded-[16px] shadow-[0_18px_48px_rgba(43,67,88,0.16)] z-40 overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#E1E8E8] flex items-center justify-between bg-white">
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-bold text-[#2B4358]">
                        Notifikasi
                      </span>
                      {unreadCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-[6px] bg-[#E4F1ED] text-[#286879] text-[10.5px] font-bold tabular-nums">
                          {unreadCount} baru
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={markNotificationsRead}
                          className="text-[11.5px] font-bold text-[#3B8290] hover:text-[#286879] cursor-pointer"
                        >
                          Tandai Dibaca
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        className="text-[11.5px] font-bold text-[#77858D] hover:text-[#2B4358] cursor-pointer"
                      >
                        Tutup
                      </button>
                    </div>
                  </div>
                  <div className="max-h-80 overflow-y-auto p-2 space-y-1.5 bg-[#F3F6F6]/45">
                    {notifications.length === 0 ? (
                      <div className="py-8 px-4 text-center text-[12px] text-[#77858D]">
                        Belum ada notifikasi.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => handleOpenNotification(n)}
                          className={`w-full text-left p-3 rounded-[11px] border text-[12px] transition-all cursor-pointer ${
                            !n.isRead
                              ? 'bg-[#E4F1ED]/55 border-[#C7E0D8] hover:bg-[#E4F1ED]/85'
                              : 'bg-white border-[#E1E8E8] hover:bg-[#F3F6F6]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#2B4358]">{n.title}</span>
                            {!n.isRead && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#286879] shrink-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#3B8290]" />
                                Baru
                              </span>
                            )}
                          </div>
                          <div className="text-[#344454] mt-1 leading-snug">
                            {n.message}
                          </div>
                          <div className="text-[10.5px] tabular-nums text-[#77858D] mt-1.5">
                            {formatDateTimeId(n.createdAt)}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile Trigger */}
            <button
              type="button"
              onClick={() => handleNavigate('profile')}
              className="hidden md:flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-[10px] border border-[#E1E8E8] bg-white hover:bg-[#F3F6F6] shadow-[2px_2px_8px_rgba(43,67,88,0.04)] transition-all cursor-pointer"
              title="Profil Akun"
            >
              <UserAvatar
                fullName={user.fullName}
                photoUrl={user.photoUrl}
                className="w-7 h-7 bg-[#2B4358] text-white text-[10.5px]"
              />
              <div className="text-left leading-tight max-w-[145px]">
                <div className="text-[12px] font-bold text-[#2B4358] truncate">
                  {user.fullName}
                </div>
              </div>
            </button>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="flex-1 p-4 sm:p-6 min-w-0 space-y-5">
          {/* Automatic Live Borrow / Return Notifications on Main Screen */}
          {unreadNotifications.length > 0 && (
            <section
              aria-live="polite"
              className="sipar-neu-card overflow-hidden no-print"
            >
              <div className="px-4 py-3 bg-gradient-to-r from-[#E4F1ED] via-[#E5EFF6] to-white border-b border-[#E1E8E8] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-[10px] bg-[#3B8290] text-white flex items-center justify-center shrink-0 sipar-neu-icon">
                    <BellRing className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-[13px] font-bold text-[#2B4358]">
                      Notifikasi Masuk ({unreadNotifications.length} belum dibaca)
                    </h2>
                    <p className="text-[11px] text-[#77858D]">
                      Pembaruan peminjaman dan pengembalian arsip terbaru
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={markNotificationsRead}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] border border-[#E1E8E8] bg-white text-[12px] font-bold text-[#286879] hover:bg-[#F3F6F6] transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  Tandai Semua Dibaca
                </button>
              </div>

              <div className="divide-y divide-[#E1E8E8] bg-white">
                {unreadNotifications.slice(0, 3).map((n) => (
                  <div
                    key={n.id}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F3F6F6]/65 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 rounded-[6px] bg-[#E5EFF6] text-[10.5px] font-bold uppercase text-[#286879]">
                          {n.relatedEntity === 'return_transactions'
                            ? 'Pengembalian'
                            : 'Peminjaman'}
                        </span>
                        <span className="text-[12.5px] font-bold text-[#2B4358]">
                          {n.title}
                        </span>
                        <span className="text-[11px] tabular-nums text-[#77858D]">
                          · {formatDateTimeId(n.createdAt)}
                        </span>
                      </div>
                      <p className="text-[12.5px] text-[#344454] mt-1 leading-snug">
                        {n.message}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenNotification(n)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] bg-[#3B8290] text-white text-[12px] font-bold hover:bg-[#286879] transition-colors cursor-pointer"
                      >
                        <span>Buka</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => markSingleNotificationRead(n.id)}
                        title="Tandai sudah dibaca"
                        className="p-1.5 rounded-[8px] border border-[#E1E8E8] bg-white text-[#77858D] hover:text-[#2B4358] hover:bg-[#F3F6F6] transition-colors cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {unreadNotifications.length > 3 && (
                <div className="px-4 py-2.5 bg-[#F3F6F6]/70 border-t border-[#E1E8E8] flex items-center justify-between text-[12px] text-[#77858D]">
                  <span>
                    +{unreadNotifications.length - 3} notifikasi belum dibaca lainnya
                  </span>
                  <button
                    type="button"
                    onClick={() => setNotifOpen(true)}
                    className="font-bold text-[#3B8290] hover:text-[#286879] cursor-pointer"
                  >
                    Lihat Semua
                  </button>
                </div>
              )}
            </section>
          )}

          {activeTab === 'dashboard' && (
            <DashboardView
              user={user}
              stats={stats}
              loading={statsLoading}
              notifications={notifications}
              officeName={officeIdentity.officeName}
              onNavigate={handleNavigate}
              onOpenLoanDetail={(id) => {
                setSelectedLoanId(id);
                setActiveTab('loans');
              }}
              onOpenNotification={handleOpenNotification}
            />
          )}

          {activeTab === 'archives' && (
            <ArchivesView
              user={user}
              initialCategoryFilter={archiveCategoryFilter}
              onNotify={notify}
              onBorrowArchive={(archive) => {
                setBorrowInitialArchive(archive);
                setEditingDraft(null);
                setLoanModalOpen(true);
              }}
              refreshSignal={refreshSignal}
            />
          )}

          {activeTab === 'loans' && (
            <LoansView
              user={user}
              initialFilter={loanFilter}
              selectedLoanId={selectedLoanId}
              onClearSelectedLoan={() => setSelectedLoanId(null)}
              onOpenNewLoan={(draft) => {
                setBorrowInitialArchive(null);
                setEditingDraft(draft || null);
                setLoanModalOpen(true);
              }}
              onNotify={notify}
              refreshSignal={refreshSignal}
            />
          )}

          {activeTab === 'returns' && isOfficer && (
            <ReturnsView
              onNotify={notify}
              onRefreshDashboard={() => setRefreshSignal((s) => s + 1)}
              refreshSignal={refreshSignal}
            />
          )}

          {activeTab === 'reports' && isOfficer && (
            <ReportsView
              onNotify={notify}
              officeIdentity={officeIdentity}
            />
          )}

          {activeTab === 'users' && isAdmin && (
            <UsersAdminView
              currentUser={user}
              officeIdentity={officeIdentity}
              onNotify={notify}
            />
          )}

          {activeTab === 'archive-log' && isAdmin && (
            <ArchiveAndLogAdminView
              onNotify={notify}
              onDataChanged={() => {
                fetchDashboardStats();
                setRefreshSignal((s) => s + 1);
              }}
            />
          )}

          {activeTab === 'audit' && isAdmin && (
            <AdminSystemView
              mode="audit"
              onNotify={notify}
              onIdentityUpdated={loadOfficeIdentity}
            />
          )}

          {activeTab === 'settings' && isAdmin && (
            <AdminSystemView
              mode="settings"
              onNotify={notify}
              onIdentityUpdated={loadOfficeIdentity}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              user={user}
              onUserUpdated={(u) => setUser(u)}
              onNotify={notify}
            />
          )}
        </main>

        <footer className="px-6 py-3 border-t border-[#E1E8E8] bg-white/80 text-[11.5px] text-[#77858D] flex flex-wrap items-center justify-between gap-2 no-print">
          <span>ARSIP MANIS — Manajemen Arsip Indramayu Sinergis</span>
          <span>
            {officeIdentity.officeName &&
            !officeIdentity.officeName.toUpperCase().includes('CIAMIS')
              ? officeIdentity.officeName
              : 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU'}
          </span>
        </footer>
      </div>

      {/* Loan Builder Modal */}
      {loanModalOpen && (
        <LoanBuilderModal
          user={user}
          initialArchive={borrowInitialArchive}
          editingDraft={editingDraft}
          onClose={() => {
            setLoanModalOpen(false);
            setBorrowInitialArchive(null);
            setEditingDraft(null);
          }}
          onSuccess={(msg) => {
            notify('success', msg);
            setRefreshSignal((s) => s + 1);
            setActiveTab('loans');
          }}
          onError={(msg) => notify('error', msg)}
          onInfo={(msg) => notify('info', msg)}
        />
      )}

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
      />
    </div>
  );
}
