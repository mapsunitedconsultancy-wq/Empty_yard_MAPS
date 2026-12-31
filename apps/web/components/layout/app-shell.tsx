'use client';

import React, { Suspense, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  BarChart3,
  BellRing,
  Boxes,
  Building2,
  Calculator,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Database,
  Droplets,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Globe,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  Moon,
  Network,
  PieChart,
  Plus,
  Receipt,
  RefreshCw,
  ScrollText,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Ship,
  Smartphone,
  Sun,
  ThermometerSnowflake,
  Truck,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { LiveSyncStatusPill } from '@/components/sync-status-pill';
import { AlertsApprovalsBell } from '@/components/layout/alerts-approvals-bell';
import { LivePcClock } from '@/components/layout/live-clock';
import { MaintenanceBanner } from '@/components/layout/maintenance-banner';
import { isPathAllowedForRole, isSurveyorOnlyRole } from '@/lib/domain/roles';
import { cn } from '@/lib/utils';

const GlobalSearchModal = dynamic(
  () => import('@/components/ui/global-search-modal').then((m) => m.GlobalSearchModal),
  { ssr: false }
);

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  live?: boolean;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'TODAY',
    items: [
      { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, live: true },
      { label: 'Yard Map', href: '/map', icon: MapIcon, live: true },
      { label: 'Find Container', href: '/stock?mode=find', icon: Search, live: true },
      { label: 'Gate In', href: '/gate-in', icon: ArrowDownToLine, live: true },
      { label: 'Gate Out', href: '/gate-out', icon: ArrowUpFromLine, live: true },
    ],
  },
  {
    title: 'YARD',
    items: [
      { label: 'Empty Stock', href: '/stock', icon: Boxes, live: true },
      { label: 'Pre-Advice & Queue', href: '/pre-advice', icon: CalendarClock, live: true },
      { label: 'EIR & Surveys', href: '/surveys', icon: ClipboardCheck, live: true },
      { label: 'Logs', href: '/logs', icon: ScrollText, live: true },
      { label: 'Yard Shift', href: '/shift', icon: RefreshCw, live: true },
      { label: 'Mark Location', href: '/mark-location', icon: MapIcon, live: true },
      { label: 'Equipment & Jobs', href: '/equipment', icon: Truck, live: true },
      { label: 'Washing', href: '/washing', icon: Droplets, live: true },
      { label: 'M&R', href: '/mr', icon: Wrench, live: true },
      { label: 'Reefer PTI', href: '/pti', icon: ThermometerSnowflake, live: true },
    ],
  },
  {
    title: 'ORDERS',
    items: [
      { label: 'Release Orders', href: '/release-orders', icon: FileCheck2, live: true },
      { label: 'Off-hire & On-hire', href: '/leasing', icon: RefreshCw, live: true },
      { label: 'Repositioning', href: '/repositioning', icon: Ship, live: true },
      { label: 'Line Contracts', href: '/contracts', icon: Calculator, live: true },
    ],
  },
  {
    title: 'BILLING',
    items: [
      { label: 'Invoices', href: '/invoices', icon: Receipt, live: true },
      { label: 'Tariff Master', href: '/tariff', icon: Calculator, live: true },
      { label: 'Collections', href: '/collections', icon: Wallet, live: true },
      { label: 'Damage Recovery', href: '/damage-recovery', icon: ShieldAlert, live: true },
    ],
  },
  {
    title: 'REPORTS',
    items: [
      { label: 'Line Reports', href: '/reports', icon: BarChart3, live: true },
      { label: 'LOLO Register', href: '/reports?report=lolo', icon: FileSpreadsheet, live: true },
      { label: 'Photo Archive', href: '/photo-archive', icon: ClipboardCheck, live: true },
      { label: 'Documents', href: '/documents', icon: FileText, live: true },
      { label: 'EDI', href: '/edi', icon: Network, live: true },
      { label: 'MIS', href: '/mis', icon: PieChart, live: true },
      { label: 'SQL Signals', href: '/intelligence', icon: Activity, live: true },
    ],
  },
  {
    title: 'ADMIN',
    items: [
      { label: 'Parties & Codes', href: '/parties', icon: Building2, live: true },
      { label: 'Masters', href: '/masters', icon: Database, live: true },
      { label: 'Communications', href: '/communications', icon: BellRing, live: true },
      { label: 'Backup & Import', href: '/backup', icon: FileSpreadsheet, live: true },
      { label: 'Users & Roles', href: '/settings?tab=roles', icon: ShieldCheck, live: true },
      { label: 'Settings', href: '/settings', icon: Settings, live: true },
    ],
  },
];

const ROUTE_TITLES: Record<string, { group: string; label: string }> = {
  '/dashboard': { group: 'Operations', label: 'Dashboard' },
  '/map': { group: 'Operations', label: 'Yard Map' },
  '/stock': { group: 'Operations', label: 'Empty Stock' },
  '/gate-in': { group: 'Gate', label: 'Gate In (Empty Return)' },
  '/gate-out': { group: 'Gate', label: 'Gate Out (Release)' },
  '/pre-advice': { group: 'Gate', label: 'Pre-Advice & Queue' },
  '/surveys': { group: 'Gate', label: 'EIR & Surveys' },
  '/logs': { group: 'Gate', label: 'Activity Logs' },
  '/shift': { group: 'Yard', label: 'Yard Shift & Placement' },
  '/mark-location': { group: 'Yard', label: 'Mark Location' },
  '/equipment': { group: 'Yard', label: 'Equipment & Work Orders' },
  '/washing': { group: 'Workshop', label: 'Washing & Cleaning' },
  '/mr': { group: 'Workshop', label: 'M&R (Estimates & Repairs)' },
  '/pti': { group: 'Workshop', label: 'Reefer PTI' },
  '/release-orders': { group: 'Orders', label: 'Release Orders' },
  '/leasing': { group: 'Orders', label: 'Off-hire & On-hire' },
  '/repositioning': { group: 'Orders', label: 'Repositioning' },
  '/contracts': { group: 'Orders', label: 'Line Contracts' },
  '/invoices': { group: 'Billing', label: 'Invoices & GST' },
  '/damage-recovery': { group: 'Billing', label: 'Damage Recovery & Charges' },
  '/collections': { group: 'Billing', label: 'Collections & AR Ageing' },
  '/tariff': { group: 'Billing', label: 'Tariff Master' },
  '/photo-archive': { group: 'Reports', label: 'Photo Archive' },
  '/reports': { group: 'Reports', label: 'Line Reports & Registers' },
  '/documents': { group: 'Reports', label: 'Documents Register' },
  '/edi': { group: 'Reports', label: 'EDI (CODECO / COPARN)' },
  '/mis': { group: 'Reports', label: 'MIS Summary' },
  '/intelligence': { group: 'Reports', label: 'Operational Signals (SQL KPIs)' },
  '/parties': { group: 'Admin', label: 'Parties & Owner Codes' },
  '/masters': { group: 'Admin', label: 'Masters' },
  '/communications': { group: 'Admin', label: 'Communications & Alerts' },
  '/backup': { group: 'Admin', label: 'Backup & Import' },
  '/settings': { group: 'Admin', label: 'Settings' },
};

function isNavItemActive(
  href: string,
  pathname: string,
  searchParams: { get(name: string): string | null } | null
): boolean {
  const [basePath = href, queryStr] = href.split('?');
  if (queryStr) {
    if (pathname !== basePath) return false;
    const target = new URLSearchParams(queryStr);
    for (const [key, value] of target.entries()) {
      if (searchParams?.get(key) !== value) return false;
    }
    return true;
  }

  // Never highlight a plain route alongside its query-scoped sibling item.
  if (basePath === '/stock' && pathname === '/stock' && searchParams?.get('mode') === 'find') {
    return false;
  }
  if (basePath === '/reports' && pathname === '/reports' && searchParams?.get('report') === 'lolo') {
    return false;
  }
  if (basePath === '/settings' && pathname === '/settings' && searchParams?.get('tab') === 'roles') {
    return false;
  }

  return pathname === basePath || (basePath === '/stock' && pathname.startsWith('/containers/'));
}

function SidebarNavItemLink({
  item,
  grpTitle,
  pathname,
  onNavigate,
}: {
  item: NavItem;
  grpTitle: string;
  pathname: string;
  onNavigate: () => void;
}) {
  const searchParams = useSearchParams();
  const active = isNavItemActive(item.href, pathname, searchParams);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      prefetch={grpTitle === 'TODAY' ? undefined : false}
      onClick={onNavigate}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
        active
          ? 'bg-[#E88B2A] font-semibold text-[#0A1628]'
          : 'text-slate-300 hover:bg-white/10 hover:text-white'
      )}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{item.label}</span>
    </Link>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    userEmail,
    memberships,
    activeMembership,
    activeDepotId,
    setActiveDepotId,
    signOut,
  } = useDepotSession();

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({
    TODAY: false,
    YARD: false,
    ORDERS: true,
    BILLING: true,
    REPORTS: true,
    ADMIN: true,
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [portalsOpen, setPortalsOpen] = useState(false);
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toggleTheme = () => {
    const next = !isDark;
    setIsDark(next);
    document.documentElement.classList.toggle('dark', next);
  };

  const breadcrumb = pathname.startsWith('/containers/')
    ? { group: 'Operations', label: `Container ${decodeURIComponent(pathname.split('/')[2] ?? '')}` }
    : ROUTE_TITLES[pathname] ?? { group: 'Operations', label: 'Depot Desk' };

  const surveyorOnly = isSurveyorOnlyRole(activeMembership?.role);
  const homeHref = surveyorOnly ? '/surveyor' : '/dashboard';

  const sidebarContent = (
    <div className="flex h-full select-none flex-col bg-[#0A1628] text-slate-200">
      <div className="border-b border-white/10 px-4 pb-3 pt-4">
        <Link href={homeHref} className="block text-left">
          <div className="font-display whitespace-nowrap text-lg font-bold tracking-tight text-white">
            MAPS <span className="text-[#E88B2A]">Empty Yard Pro</span>
          </div>
          <div className="mt-0.5 truncate text-[11px] text-slate-400">
            {activeMembership?.depot?.name ?? 'Empty Container Depot'}
          </div>
        </Link>

        <div className="mt-3">
          <select
            value={activeDepotId ?? ''}
            onChange={(e) => setActiveDepotId(e.target.value)}
            aria-label="Select depot"
            className="w-full rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-xs text-slate-100 focus:border-[#E88B2A] focus:outline-none"
          >
            {memberships.length === 0 ? (
              <option value="" className="bg-[#0A1628]">
                No depot assigned
              </option>
            ) : (
              memberships.map((m) => (
                <option key={m.depot_id} value={m.depot_id} className="bg-[#0A1628]">
                  {m.depot?.name ?? m.depot_id}
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      <nav className="flex-1 space-y-1.5 overflow-y-auto px-2.5 py-2.5">
        {surveyorOnly && (
          <Link
            href="/surveyor"
            onClick={() => setMobileMenuOpen(false)}
            className="mb-1 flex w-full items-center gap-2.5 rounded-lg bg-[#E88B2A] px-2.5 py-2 text-xs font-bold text-[#0A1628]"
          >
            <Smartphone className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Surveyor Mobile App</span>
          </Link>
        )}
        {NAV_GROUPS.map((grp) => {
          const visibleItems = grp.items.filter((it) => {
            if (it.href === '/backup') {
              return ['depot_manager', 'gate_supervisor', 'company_admin', 'super_admin'].includes(
                activeMembership?.role ?? ''
              );
            }
            return isPathAllowedForRole(activeMembership?.role, it.href);
          });
          if (visibleItems.length === 0) return null;
          const isCollapsed = Boolean(collapsed[grp.title]);
          return (
            <div key={grp.title}>
              <button
                type="button"
                onClick={() => setCollapsed((prev) => ({ ...prev, [grp.title]: !prev[grp.title] }))}
                className="flex w-full items-center justify-between px-2 py-1 text-[11px] font-semibold tracking-wider text-slate-400 hover:text-slate-200"
              >
                <span>{grp.title}</span>
                {isCollapsed ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </button>
              {!isCollapsed && (
                <div className="mt-0.5 space-y-0.5">
                  {visibleItems.map((it) => {
                    const Icon = it.icon;

                    if (!it.live) {
                      return (
                        <div
                          key={it.href}
                          title="Coming in next porting batch"
                          className="flex w-full cursor-not-allowed items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs text-slate-500"
                        >
                          <span className="flex items-center gap-2.5 truncate">
                            <Icon className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{it.label}</span>
                          </span>
                          <span className="text-[10px] text-slate-600">Soon</span>
                        </div>
                      );
                    }

                    const fallbackActive = isNavItemActive(it.href, pathname, null);
                    return (
                      <Suspense
                        key={it.href}
                        fallback={
                          <Link
                            href={it.href}
                            prefetch={false}
                            className={cn(
                              'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
                              fallbackActive
                                ? 'bg-[#E88B2A] font-semibold text-[#0A1628]'
                                : 'text-slate-300 hover:bg-white/10 hover:text-white'
                            )}
                          >
                            <Icon className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{it.label}</span>
                          </Link>
                        }
                      >
                        <SidebarNavItemLink
                          item={it}
                          grpTitle={grp.title}
                          pathname={pathname}
                          onNavigate={() => setMobileMenuOpen(false)}
                        />
                      </Suspense>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="space-y-2 border-t border-white/10 bg-[#07101E] p-3">
        <div className="min-w-0">
          <div className="truncate text-xs font-medium text-slate-100">{userEmail ?? 'Guest'}</div>
          <div className="font-mono-code truncate text-[11px] text-slate-400">
            {activeMembership?.role ?? 'no role'}
          </div>
        </div>
        <button
          type="button"
          onClick={async () => {
            await signOut();
            router.push('/login');
          }}
          className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-white/5 text-xs font-medium text-slate-200 hover:bg-white/10"
        >
          <LogOut className="h-3.5 w-3.5" />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F4EFE6] text-[#0A1628] dark:bg-[#0B1320] dark:text-slate-100">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 lg:block">
        {sidebarContent}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="h-full w-64 shadow-2xl">{sidebarContent}</div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileMenuOpen(false)}>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="m-3 rounded-lg bg-white/15 p-2 text-white"
              aria-label="Close navigation"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-[#E2DBD0] bg-white/95 px-4 backdrop-blur-sm dark:border-slate-800 dark:bg-[#131D2E]/95 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-700 dark:border-slate-700 dark:text-slate-200 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-1.5 truncate text-xs sm:text-sm">
              <span className="hidden text-slate-400 sm:inline">{breadcrumb.group}</span>
              <span className="hidden text-slate-300 sm:inline">/</span>
              <span className="truncate font-semibold text-slate-900 dark:text-white">
                {breadcrumb.label}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              title="Search container, slot, RO or booking (⌘K)"
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg border border-[#E3E5E9] bg-white px-3 py-1.5 text-xs text-slate-600 transition-colors hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Search box, slot, booking</span>
              <kbd className="font-mono-code hidden rounded border border-[#E3E5E9] bg-slate-50 px-1.5 py-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-900 sm:inline">
                ⌘K
              </kbd>
            </button>

            <LivePcClock className="hidden sm:inline-flex" />

            <LiveSyncStatusPill className="hidden sm:inline-flex" />

            {!surveyorOnly && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setPortalsOpen((p) => !p)}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E3E5E9] bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Globe className="h-3.5 w-3.5 text-[#E88B2A]" />
                <span className="hidden sm:inline">Portals</span>
                <ChevronDown className="h-3 w-3 text-slate-400" />
              </button>
              {portalsOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setPortalsOpen(false)} />
                  <div className="absolute right-0 z-50 mt-1.5 w-52 space-y-0.5 rounded-xl border border-[#E3E5E9] bg-white p-1.5 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900">
                    <Link
                      href="/surveyor"
                      onClick={() => setPortalsOpen(false)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Smartphone className="h-3.5 w-3.5 text-[#E88B2A]" />
                      Surveyor App (Mobile)
                    </Link>
                    <Link
                      href="/handler"
                      onClick={() => setPortalsOpen(false)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Truck className="h-3.5 w-3.5 text-teal-600" />
                      Handler Tablet (ECH)
                    </Link>
                    <Link
                      href="/line"
                      onClick={() => setPortalsOpen(false)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Ship className="h-3.5 w-3.5 text-sky-600" />
                      Shipping Line Portal
                    </Link>
                    <Link
                      href="/portal"
                      onClick={() => setPortalsOpen(false)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Building2 className="h-3.5 w-3.5 text-indigo-600" />
                      Transporter / CHA Portal
                    </Link>
                    <Link
                      href="/track"
                      onClick={() => setPortalsOpen(false)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <Search className="h-3.5 w-3.5 text-emerald-600" />
                      Public Container Track
                    </Link>
                    <Link
                      href="/device"
                      onClick={() => setPortalsOpen(false)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-slate-600" />
                      PIN Unlock (Device)
                    </Link>
                  </div>
                </>
              )}
            </div>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="rounded-lg border border-[#E3E5E9] p-2 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <AlertsApprovalsBell />

            <Link
              href={surveyorOnly ? '/surveyor' : '/gate-in'}
              className="hidden items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#E88B2A] px-3 py-1.5 text-xs font-semibold text-[#0A1628] transition-colors hover:bg-[#d67d20] sm:inline-flex"
            >
              <Plus className="h-3.5 w-3.5" />
              New Gate-In
            </Link>
          </div>
        </header>

        <MaintenanceBanner />

        <main
          className={cn(
            'w-full flex-1',
            pathname === '/map' ? 'overflow-hidden p-0' : 'mx-auto max-w-[1600px] p-4 lg:p-6'
          )}
        >
          {children}
        </main>
      </div>

      {searchOpen ? (
        <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
      ) : null}
    </div>
  );
}
