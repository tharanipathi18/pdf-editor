import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  Cloud,
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Lock,
  LogOut,
  Megaphone,
  RefreshCw,
  Server,
  Upload,
  Wrench,
} from 'lucide-react';
import {
  getAdSlots,
  getAdminAuthState,
  getAnalyticsEvents,
  getCachedSiteConfig,
  getSiteConfig,
  getSupabaseSyncStatus,
  isSupabaseConnected,
  normalizeBackendUrl,
  normalizeToolKey,
  SERVER_ENGINE_TOOLS,
  signInAdmin,
  signOutAdmin,
  subscribeAdminAuth,
  subscribeSupabaseSyncStatus,
  updateAdSlot,
  updateSiteConfig,
  uploadAdBanner,
  verifyAdminSession,
} from '../lib/adminService';
import { TOOLS_REGISTRY } from '../config/toolsRegistry';
import ToolIcon from '../components/common/ToolIcon';

const MONTHLY_SERVER_QUOTA = 2000;

const TIMEFRAMES = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 Days' },
  { id: 'month', label: 'This Month' },
  { id: 'all', label: 'All Time' },
];

const CORE_BREAKDOWN_TOOLS = [
  { id: 'word-to-pdf', label: 'Word to PDF' },
  { id: 'ppt_to_pdf', label: 'PPT to PDF' },
  { id: 'pdf-to-word', label: 'PDF to Word' },
  { id: 'edit-pdf', label: 'Edit PDF' },
  { id: 'merge-pdf', label: 'Merge' },
  { id: 'split-pdf', label: 'Split' },
  { id: 'compress-pdf', label: 'Compress' },
];

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function formatDayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export default function AdminPanel() {
  const [authState, setAuthState] = useState(() => getAdminAuthState());
  const isAuthed = authState.isAdmin;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');

  const [activeTab, setActiveTab] = useState('analytics');
  const [timeframe, setTimeframe] = useState('7d');
  const [isLoading, setIsLoading] = useState(false);
  const [events, setEvents] = useState([]);
  const [adSlots, setAdSlots] = useState([]);
  const [siteConfig, setSiteConfig] = useState(null);
  const [referenceNowMs, setReferenceNowMs] = useState(() => Date.now());

  // Ads Manager working state
  const [slotSaveState, setSlotSaveState] = useState({});
  const [slotUploadState, setSlotUploadState] = useState({});

  // Server & Maintenance working state
  const [syncStatus, setSyncStatus] = useState(() => getSupabaseSyncStatus());
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceMsg, setMaintenanceMsg] = useState('');
  const [maintenanceFeedback, setMaintenanceFeedback] = useState('');
  const [disabledTools, setDisabledTools] = useState([]);
  const [toolConfigFeedback, setToolConfigFeedback] = useState('');
  const [activeBackend, setActiveBackend] = useState('render');
  const [cloudrunUrl, setCloudrunUrl] = useState('');
  const [renderUrl, setRenderUrl] = useState('');
  const [configFeedback, setConfigFeedback] = useState('');
  const [pingResult, setPingResult] = useState({ render: null, cloudrun: null });

  const loadDashboardData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [cfgResult, slotsResult, analyticsResult] = await Promise.allSettled([
        getSiteConfig(),
        getAdSlots(),
        getAnalyticsEvents(),
      ]);

      const cfg =
        cfgResult.status === 'fulfilled' ? cfgResult.value : getCachedSiteConfig();
      setSiteConfig(cfg);
      setMaintenanceMode(Boolean(cfg.maintenance_mode));
      setMaintenanceMsg(cfg.maintenance_message || '');
      setDisabledTools(Array.isArray(cfg.disabled_tools) ? cfg.disabled_tools : []);
      setActiveBackend(cfg.active_backend || 'render');
      setCloudrunUrl(cfg.cloudrun_url || '');
      setRenderUrl(cfg.render_url || '');

      if (slotsResult.status === 'fulfilled') setAdSlots(slotsResult.value);
      if (analyticsResult.status === 'fulfilled') setEvents(analyticsResult.value);
      setSyncStatus(getSupabaseSyncStatus());
      setReferenceNowMs(Date.now());
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribeSync = subscribeSupabaseSyncStatus(setSyncStatus);
    const unsubscribeAuth = subscribeAdminAuth(setAuthState);
    verifyAdminSession().catch(() => {});
    return () => {
      unsubscribeSync();
      unsubscribeAuth();
    };
  }, []);

  useEffect(() => {
    if (!isAuthed) return undefined;
    const t = setTimeout(() => {
      loadDashboardData();
    }, 0);
    return () => clearTimeout(t);
  }, [isAuthed, loadDashboardData]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setAuthError('');
    setIsSigningIn(true);
    try {
      await signInAdmin({ email, password });
      setPassword('');
    } catch (err) {
      setAuthError(err?.message || 'Administrator sign-in failed.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleLogout = async () => {
    await signOutAdmin();
    setEmail('');
    setPassword('');
    setEvents([]);
  };

  // ---------------- Analytics Computations ----------------
  const monthServerConversions = useMemo(() => {
    const cur = new Date(referenceNowMs);
    const monthStart = new Date(cur.getFullYear(), cur.getMonth(), 1);
    return events.filter((ev) => {
      if (ev.event_type !== 'tool_run') return false;
      if (!SERVER_ENGINE_TOOLS.has(ev.tool_name)) return false;
      const dt = new Date(ev.created_at);
      return dt >= monthStart;
    }).length;
  }, [events, referenceNowMs]);

  const filteredEvents = useMemo(() => {
    const todayStart = startOfDay(new Date(referenceNowMs));
    const sevenDaysAgo = new Date(todayStart);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    const curMonthStart = new Date(todayStart.getFullYear(), todayStart.getMonth(), 1);

    return events.filter((ev) => {
      if (timeframe === 'all') return true;
      const dt = new Date(ev.created_at);
      if (timeframe === 'today') return dt >= todayStart;
      if (timeframe === '7d') return dt >= sevenDaysAgo;
      if (timeframe === 'month') return dt >= curMonthStart;
      return true;
    });
  }, [events, timeframe, referenceNowMs]);

  const kpis = useMemo(() => {
    const visitors = new Set();
    let pageViews = 0;
    let serverRuns = 0;
    let clientRuns = 0;
    let completed = 0;
    let totalFinished = 0;
    let durationSum = 0;
    let durationCount = 0;

    for (const ev of filteredEvents) {
      if (ev.session_id) visitors.add(ev.session_id);
      if (ev.event_type === 'page_view') {
        pageViews += 1;
      } else if (ev.event_type === 'tool_run') {
        if (SERVER_ENGINE_TOOLS.has(ev.tool_name)) {
          serverRuns += 1;
        } else {
          clientRuns += 1;
        }
        if (ev.status === 'success' || ev.status === 'error') {
          totalFinished += 1;
          if (ev.status === 'success') completed += 1;
        }
        if (typeof ev.duration_ms === 'number' && ev.duration_ms >= 0) {
          durationSum += ev.duration_ms;
          durationCount += 1;
        }
      }
    }

    const successRate = totalFinished > 0 ? Math.round((completed / totalFinished) * 100) : 100;
    const avgConversionSec = durationCount > 0 ? (durationSum / durationCount / 1000).toFixed(1) : '0.0';

    return {
      uniqueVisitors: visitors.size,
      totalPageViews: pageViews,
      serverRuns,
      clientRuns,
      successRate,
      avgConversionSec,
    };
  }, [filteredEvents]);

  const dailyBars = useMemo(() => {
    const daysCount = timeframe === 'today' ? 1 : timeframe === 'month' ? 14 : 7;
    const buckets = [];
    const today = startOfDay(new Date(referenceNowMs));

    for (let i = daysCount - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const key = formatDayKey(d);
      buckets.push({
        key,
        label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        views: 0,
        runs: 0,
      });
    }

    const byKey = new Map(buckets.map((b) => [b.key, b]));
    for (const ev of filteredEvents) {
      const d = new Date(ev.created_at);
      if (Number.isNaN(d.getTime())) continue;
      const bucket = byKey.get(formatDayKey(d));
      if (!bucket) continue;
      if (ev.event_type === 'page_view') bucket.views += 1;
      if (ev.event_type === 'tool_run') bucket.runs += 1;
    }

    const maxTotal = Math.max(
      1,
      ...buckets.map((b) => b.views + b.runs)
    );
    return buckets.map((b) => ({
      ...b,
      total: b.views + b.runs,
      pct: Math.round(((b.views + b.runs) / maxTotal) * 100),
      viewsPct: Math.round((b.views / maxTotal) * 100),
      runsPct: Math.round((b.runs / maxTotal) * 100),
    }));
  }, [filteredEvents, timeframe, referenceNowMs]);

  const toolBreakdown = useMemo(() => {
    const map = new Map();
    for (const core of CORE_BREAKDOWN_TOOLS) {
      map.set(core.id, {
        id: core.id,
        label: core.label,
        isServer: SERVER_ENGINE_TOOLS.has(core.id),
        runs: 0,
        success: 0,
        durationSum: 0,
        durationCount: 0,
      });
    }

    for (const ev of filteredEvents) {
      if (ev.event_type !== 'tool_run' || !ev.tool_name) continue;
      const metricKey = ev.tool_name === 'ppt-to-pdf' ? 'ppt_to_pdf' : ev.tool_name;
      if (!map.has(metricKey)) {
        map.set(metricKey, {
          id: metricKey,
          label: metricKey,
          isServer: SERVER_ENGINE_TOOLS.has(metricKey),
          runs: 0,
          success: 0,
          durationSum: 0,
          durationCount: 0,
        });
      }
      const row = map.get(metricKey);
      row.runs += 1;
      if (ev.status === 'success') row.success += 1;
      if (typeof ev.duration_ms === 'number' && ev.duration_ms >= 0) {
        row.durationSum += ev.duration_ms;
        row.durationCount += 1;
      }
    }

    return Array.from(map.values()).map((r) => ({
      ...r,
      successRate: r.runs > 0 ? Math.round((r.success / r.runs) * 100) : 0,
      avgSec: r.durationCount > 0 ? (r.durationSum / r.durationCount / 1000).toFixed(1) : '0.0',
    }));
  }, [filteredEvents]);

  const deviceSplit = useMemo(() => {
    let mobile = 0;
    let desktop = 0;
    for (const ev of filteredEvents) {
      if (ev.device_type === 'mobile') mobile += 1;
      else desktop += 1;
    }
    const total = mobile + desktop;
    const mobilePct = total > 0 ? Math.round((mobile / total) * 100) : 0;
    const desktopPct = total > 0 ? 100 - mobilePct : 100;
    return { mobile, desktop, total, mobilePct, desktopPct };
  }, [filteredEvents]);

  const adStatsBySlot = useMemo(() => {
    const stats = {};
    for (const slot of adSlots) {
      const evImpressions = events.filter(
        (e) => e.event_type === 'ad_impression' && e.tool_name === slot.slot_key
      ).length;
      const evClicks = events.filter(
        (e) => e.event_type === 'ad_click' && e.tool_name === slot.slot_key
      ).length;
      const impressions = Math.max(Number(slot.impressions) || 0, evImpressions);
      const clicks = Math.max(Number(slot.clicks) || 0, evClicks);
      const ctr = impressions > 0 ? ((clicks / impressions) * 100).toFixed(1) : '0.0';
      stats[slot.slot_key] = { impressions, clicks, ctr };
    }
    return stats;
  }, [adSlots, events]);

  const handleExportCsv = () => {
    const headers = [
      'created_at',
      'event_type',
      'page_path',
      'tool_name',
      'status',
      'duration_ms',
      'device_type',
      'session_id',
    ];
    const rows = [
      headers.join(','),
      ...filteredEvents.map((ev) =>
        [
          escapeCsvCell(ev.created_at),
          escapeCsvCell(ev.event_type),
          escapeCsvCell(ev.page_path),
          escapeCsvCell(ev.tool_name),
          escapeCsvCell(ev.status),
          escapeCsvCell(ev.duration_ms),
          escapeCsvCell(ev.device_type),
          escapeCsvCell(ev.session_id),
        ].join(',')
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `doom-pdf-analytics-${timeframe}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // ---------------- Ads Manager Handlers ----------------
  const updateLocalSlotField = (slotKey, patch) => {
    setAdSlots((prev) =>
      prev.map((slot) => (slot.slot_key === slotKey ? { ...slot, ...patch } : slot))
    );
  };

  const handleSaveSlot = async (slot) => {
    setSlotSaveState((prev) => ({ ...prev, [slot.slot_key]: 'saving' }));
    try {
      await updateAdSlot(slot.slot_key, {
        enabled: slot.enabled,
        ad_type: slot.ad_type === 'text' ? 'text' : 'banner',
        image_url: slot.image_url,
        link_url: slot.link_url,
        text_ad: slot.text_ad,
      });
      setSlotSaveState((prev) => ({ ...prev, [slot.slot_key]: 'saved' }));
      setTimeout(() => {
        setSlotSaveState((prev) => ({ ...prev, [slot.slot_key]: '' }));
      }, 2500);
    } catch (err) {
      setSlotSaveState((prev) => ({
        ...prev,
        [slot.slot_key]: `error:${err.message || 'Save failed'}`,
      }));
    }
  };

  const handleBannerFileUpload = async (slotKey, file) => {
    if (!file) return;
    setSlotUploadState((prev) => ({ ...prev, [slotKey]: 'uploading' }));
    try {
      const publicUrl = await uploadAdBanner(slotKey, file);
      updateLocalSlotField(slotKey, { image_url: publicUrl, ad_type: 'banner' });
      setSlotUploadState((prev) => ({ ...prev, [slotKey]: 'uploaded' }));
      setTimeout(() => {
        setSlotUploadState((prev) => ({ ...prev, [slotKey]: '' }));
      }, 2500);
    } catch (err) {
      setSlotUploadState((prev) => ({
        ...prev,
        [slotKey]: `error:${err.message || 'Upload failed'}`,
      }));
    }
  };

  // ---------------- Server & Maintenance Handlers ----------------
  const saveSitePatch = async (patch, setFeedback) => {
    setFeedback('saving');
    try {
      const updated = await updateSiteConfig(patch);
      setSiteConfig(updated);
      if (Array.isArray(updated?.disabled_tools)) {
        setDisabledTools(updated.disabled_tools);
      }
      setSyncStatus(getSupabaseSyncStatus());
      setFeedback(
        isSupabaseConnected()
          ? 'Saved globally for all users'
          : 'Saved locally in this browser only — add Supabase env vars for global sync.'
      );
      setTimeout(() => setFeedback(''), 4000);
    } catch (err) {
      setSyncStatus(getSupabaseSyncStatus());
      setFeedback(`Error: ${err?.message || 'Could not save settings.'}`);
    }
  };

  const hasUnsavedToolChanges = useMemo(() => {
    const saved = Array.isArray(siteConfig?.disabled_tools) ? siteConfig.disabled_tools : [];
    if (saved.length !== disabledTools.length) return true;
    const savedSet = new Set(saved);
    return disabledTools.some((key) => !savedSet.has(key));
  }, [disabledTools, siteConfig]);

  const handleToggleTool = (toolId) => {
    const key = normalizeToolKey(toolId);
    if (!key) return;
    setDisabledTools((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
    setToolConfigFeedback('');
  };

  const handleSaveToolSettings = () =>
    saveSitePatch({ disabled_tools: disabledTools }, setToolConfigFeedback);

  const handlePingBackend = async (backendKey, rawUrl) => {
    const cleanUrl = normalizeBackendUrl(rawUrl);
    if (!cleanUrl) {
      setPingResult((prev) => ({
        ...prev,
        [backendKey]: { ok: false, message: 'No URL configured' },
      }));
      return;
    }

    setPingResult((prev) => ({ ...prev, [backendKey]: { loading: true } }));
    const startedAt = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);

    try {
      const res = await fetch(`${cleanUrl}/health`, {
        method: 'GET',
        signal: controller.signal,
      });
      const latencyMs = Math.round(performance.now() - startedAt);
      setPingResult((prev) => ({
        ...prev,
        [backendKey]: {
          ok: res.ok,
          status: res.status,
          latencyMs,
          message: res.ok ? `Healthy (${latencyMs} ms)` : `HTTP ${res.status} (${latencyMs} ms)`,
        },
      }));
    } catch (err) {
      const latencyMs = Math.round(performance.now() - startedAt);
      setPingResult((prev) => ({
        ...prev,
        [backendKey]: {
          ok: false,
          message: `${err?.name === 'AbortError' ? 'Timed out' : err?.message || 'Failed'} (${latencyMs} ms)`,
        },
      }));
    } finally {
      clearTimeout(timer);
    }
  };

  // ---------------- Authenticated Admin Login View ----------------
  if (!isAuthed) {
    const supabaseReady = isSupabaseConnected();

    return (
      <div className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-[14px] bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[var(--accent-red)] flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display font-extrabold text-xl uppercase text-[var(--text-primary)]">
                Admin <span className="text-[var(--accent-red)]">Access</span>
              </h1>
              <p className="text-xs text-[var(--text-secondary)]">
                Sign in with your Supabase administrator account.
              </p>
            </div>
          </div>

          {!authState.checked && supabaseReady ? (
            <div className="py-6 text-center text-xs text-[var(--text-secondary)]">
              Verifying administrator session...
            </div>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              {!supabaseReady && (
                <div
                  role="alert"
                  className="rounded-[12px] border border-[var(--accent-red)]/55 bg-[var(--accent-red)]/10 p-3 text-xs text-[var(--accent-red)] space-y-1"
                >
                  <p className="font-semibold">Supabase Auth Not Configured</p>
                  <p className="opacity-90">
                    Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY and assign{' '}
                    <code className="font-mono">app_metadata.role = &apos;admin&apos;</code> in
                    Supabase Auth. Unauthenticated admin access is disabled.
                  </p>
                </div>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="admin-email"
                  className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block"
                >
                  Admin Email
                </label>
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@yourdomain.com"
                  disabled={!supabaseReady || isSigningIn}
                  required
                  className="w-full h-12 px-4 rounded-[14px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-red)] disabled:opacity-60"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="admin-password"
                  className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password..."
                    disabled={!supabaseReady || isSigningIn}
                    required
                    className="w-full h-12 pl-4 pr-11 rounded-[14px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-red)] disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer p-1"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {authError && (
                <p className="text-xs font-semibold text-[var(--accent-red)]">{authError}</p>
              )}

              <button
                type="submit"
                disabled={!supabaseReady || isSigningIn}
                className="w-full py-3.5 px-5 rounded-[14px] bg-[var(--accent-red)] hover:bg-[var(--accent-red-hover)] text-[var(--accent-text)] font-display font-bold text-sm transition-all duration-150 active:scale-[0.97] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSigningIn ? 'Signing in...' : 'Sign In to Control Panel'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const quotaPct = Math.min(100, Math.round((monthServerConversions / MONTHLY_SERVER_QUOTA) * 100));

  return (
    <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 pt-6 sm:pt-10 pb-14 space-y-6">
      {/* Admin Top Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div className="space-y-1">
          <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
            <Link to="/" className="hover:text-[var(--text-primary)]">
              Home
            </Link>
            <span>/</span>
            <span className="text-[var(--accent-red)]">Admin</span>
          </div>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl uppercase tracking-tight text-[var(--text-primary)]">
            DOOM PDF <span className="text-[var(--accent-red)]">Control Panel</span>
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadDashboardData}
            disabled={isLoading}
            className="h-9 px-3.5 rounded-[14px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-red)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-[var(--accent-red)]' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="h-9 px-3.5 rounded-[14px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-red)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Lock</span>
          </button>
        </div>
      </header>

      {/* Live Global Sync Status Banner */}
      {syncStatus.isGlobalSyncActive ? (
        <div
          role="status"
          style={{
            backgroundColor: 'var(--status-live-bg)',
            borderColor: 'var(--status-live-border)',
            color: 'var(--status-live-text)',
          }}
          className="rounded-[14px] border px-4 py-2.5 flex items-center justify-between gap-3 text-xs font-semibold"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Cloud className="w-4 h-4 shrink-0" strokeWidth={2} />
            <span>Global Cloud Sync Active (Supabase)</span>
          </div>
          <span className="font-mono text-[10px] uppercase tracking-wider shrink-0 opacity-85">
            Live across all visitors
          </span>
        </div>
      ) : (
        <div
          role="alert"
          className="rounded-[14px] border border-[var(--accent-red)]/55 bg-[var(--accent-red)]/10 px-4 py-3 flex items-start gap-2.5 text-xs text-[var(--accent-red)]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={2} />
          <div className="space-y-1 min-w-0">
            <p className="font-semibold leading-snug">
              Local-Only Mode — Add VITE_SUPABASE_URL &amp; VITE_SUPABASE_ANON_KEY in Vercel so
              changes apply to all visitors
            </p>
            {syncStatus.error && (
              <p className="font-mono text-[11px] opacity-90 break-words">
                Supabase error: {syncStatus.error}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Main Navigation Tabs */}
      <nav aria-label="Admin sections" className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {[
          { id: 'analytics', label: 'Pro Analytics', Icon: BarChart3 },
          { id: 'ads', label: 'Ads Manager', Icon: Megaphone },
          { id: 'server', label: 'Server & Maintenance', Icon: Server },
        ].map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`shrink-0 h-10 px-4 rounded-[99px] text-xs font-semibold inline-flex items-center gap-2 transition-colors duration-150 cursor-pointer ${
                active
                  ? 'bg-[var(--accent-red)] text-[var(--accent-text)] font-bold'
                  : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* ==================== TAB 1: PRO ANALYTICS ==================== */}
      {activeTab === 'analytics' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {TIMEFRAMES.map((tf) => {
                const active = timeframe === tf.id;
                return (
                  <button
                    key={tf.id}
                    type="button"
                    onClick={() => setTimeframe(tf.id)}
                    className={`shrink-0 h-8 px-3 rounded-[99px] text-xs font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--text-primary)] text-[var(--bg-primary)]'
                        : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {tf.label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="h-9 px-4 rounded-[14px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-red)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[var(--accent-red)]" />
              <span>Export CSV</span>
            </button>
          </div>

          {/* KPI Cards */}
          <div className="grid grid-cols-2 min-[760px]:grid-cols-3 min-[1100px]:grid-cols-6 gap-3 sm:gap-4">
            <div className="p-4 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                Unique Visitors
              </span>
              <span className="font-display font-extrabold text-2xl text-[var(--text-primary)] block">
                {kpis.uniqueVisitors}
              </span>
            </div>

            <div className="p-4 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                Total Page Views
              </span>
              <span className="font-display font-extrabold text-2xl text-[var(--text-primary)] block">
                {kpis.totalPageViews}
              </span>
            </div>

            <div className="p-4 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2 col-span-2 min-[760px]:col-span-1">
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)]">
                  Server Quota (Mo)
                </span>
                <span className="font-mono text-[10px] font-bold text-[var(--accent-red)]">
                  {quotaPct}%
                </span>
              </div>
              <span className="font-display font-extrabold text-xl text-[var(--text-primary)] block">
                {monthServerConversions}{' '}
                <span className="text-xs font-mono font-normal text-[var(--text-secondary)]">
                  / 2,000
                </span>
              </span>
              <div className="h-1.5 w-full rounded-[99px] bg-[var(--bg-surface-hover)] overflow-hidden">
                <div
                  style={{ width: `${quotaPct}%` }}
                  className="h-full rounded-[99px] bg-[var(--accent-red)] transition-all duration-300"
                />
              </div>
            </div>

            <div className="p-4 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                Client Tool Runs
              </span>
              <span className="font-display font-extrabold text-2xl text-[var(--text-primary)] block">
                {kpis.clientRuns}
              </span>
            </div>

            <div className="p-4 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                Success Rate
              </span>
              <span className="font-display font-extrabold text-2xl text-[var(--text-primary)] block">
                {kpis.successRate}%
              </span>
            </div>

            <div className="p-4 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-1">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                Avg Time
              </span>
              <span className="font-display font-extrabold text-2xl text-[var(--text-primary)] block">
                {kpis.avgConversionSec}s
              </span>
            </div>
          </div>

          {/* Daily Trend Bar Chart & Device Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8 p-5 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display font-bold text-base text-[var(--text-primary)]">
                    Daily Activity Trend
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Page views &amp; tool executions across the selected period
                  </p>
                </div>
                <div className="flex items-center gap-3 font-mono text-[10px] uppercase text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[var(--accent-red)]" /> Views
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[var(--text-primary)]" /> Runs
                  </span>
                </div>
              </div>

              <div className="h-44 flex items-end gap-2 pt-4">
                {dailyBars.map((bar) => (
                  <div
                    key={bar.key}
                    className="flex-1 min-w-0 flex flex-col items-center gap-1.5 h-full justify-end group"
                    title={`${bar.label}: ${bar.views} views, ${bar.runs} runs`}
                  >
                    <span className="font-mono text-[10px] text-[var(--text-secondary)] opacity-0 group-hover:opacity-100 transition-opacity">
                      {bar.total}
                    </span>
                    <div className="w-full max-w-[34px] h-32 flex flex-col justify-end gap-0.5 rounded-t-[8px] bg-[var(--bg-surface-hover)] p-0.5 overflow-hidden">
                      {bar.runs > 0 && (
                        <div
                          style={{ height: `${Math.max(6, bar.runsPct)}%` }}
                          className="w-full rounded-[4px] bg-[var(--text-primary)]"
                        />
                      )}
                      {bar.views > 0 && (
                        <div
                          style={{ height: `${Math.max(6, bar.viewsPct)}%` }}
                          className="w-full rounded-[4px] bg-[var(--accent-red)]"
                        />
                      )}
                    </div>
                    <span className="font-mono text-[9px] text-[var(--text-secondary)] truncate w-full text-center">
                      {bar.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-4 p-5 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-col justify-between gap-4">
              <div className="space-y-1">
                <h2 className="font-display font-bold text-base text-[var(--text-primary)]">
                  Device Split
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Viewport traffic breakdown across mobile &amp; desktop
                </p>
              </div>

              <div className="space-y-4">
                <div className="h-3 w-full rounded-[99px] bg-[var(--bg-surface-hover)] overflow-hidden flex">
                  <div
                    style={{ width: `${deviceSplit.desktopPct}%` }}
                    className="h-full bg-[var(--accent-red)]"
                  />
                  <div
                    style={{ width: `${deviceSplit.mobilePct}%` }}
                    className="h-full bg-[var(--text-primary)]"
                  />
                </div>

                <div className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-[var(--text-primary)] font-medium">
                      <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent-red)]" />
                      Desktop
                    </span>
                    <span className="font-mono text-[var(--text-secondary)]">
                      {deviceSplit.desktop} ({deviceSplit.desktopPct}%)
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 text-[var(--text-primary)] font-medium">
                      <span className="w-2.5 h-2.5 rounded-full bg-[var(--text-primary)]" />
                      Mobile
                    </span>
                    <span className="font-mono text-[var(--text-secondary)]">
                      {deviceSplit.mobile} ({deviceSplit.mobilePct}%)
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Tool Breakdown Table */}
          <div className="rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <h2 className="font-display font-bold text-base text-[var(--text-primary)]">
                Tool Breakdown
              </h2>
              <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-secondary)]">
                {toolBreakdown.length} tools tracked
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] bg-[var(--bg-primary)]">
                    <th className="py-3 px-5">Tool</th>
                    <th className="py-3 px-4">Engine</th>
                    <th className="py-3 px-4 text-right">Runs</th>
                    <th className="py-3 px-4 text-right">Success Rate</th>
                    <th className="py-3 px-5 text-right">Avg Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {toolBreakdown.map((row) => (
                    <tr key={row.id} className="hover:bg-[var(--bg-surface-hover)]/60">
                      <td className="py-3 px-5 font-semibold text-[var(--text-primary)]">
                        {row.label}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded-[99px] border ${
                            row.isServer
                              ? 'border-[var(--accent-red)]/50 text-[var(--accent-red)]'
                              : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {row.isServer ? 'Server' : 'Client'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[var(--text-primary)]">
                        {row.runs}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-[var(--text-secondary)]">
                        {row.runs > 0 ? `${row.successRate}%` : '—'}
                      </td>
                      <td className="py-3 px-5 text-right font-mono text-[var(--text-secondary)]">
                        {row.runs > 0 ? `${row.avgSec}s` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: ADS MANAGER ==================== */}
      {activeTab === 'ads' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {adSlots.map((slot) => {
            const metrics = adStatsBySlot[slot.slot_key] || { impressions: 0, clicks: 0, ctr: '0.0' };
            const saveStatus = slotSaveState[slot.slot_key] || '';
            const uploadStatus = slotUploadState[slot.slot_key] || '';

            return (
              <div
                key={slot.slot_key}
                className="rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 space-y-5"
              >
                <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-display font-bold text-base text-[var(--text-primary)]">
                        {slot.label}
                      </h2>
                      <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded-[99px] bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        {slot.slot_key}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">{slot.placement}</p>
                  </div>

                  {/* Active Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={slot.enabled}
                    onClick={() => updateLocalSlotField(slot.slot_key, { enabled: !slot.enabled })}
                    className={`relative w-11 h-6 rounded-[99px] transition-colors duration-150 cursor-pointer shrink-0 ${
                      slot.enabled ? 'bg-[var(--accent-red)]' : 'bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)]'
                    }`}
                    title={slot.enabled ? 'Enabled' : 'Disabled'}
                  >
                    <span
                      style={{
                        transform: slot.enabled ? 'translateX(20px)' : 'translateX(2px)',
                      }}
                      className="block w-5 h-5 rounded-full bg-white transition-transform duration-150"
                    />
                  </button>
                </div>

                {/* Live Counters */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-[12px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-center">
                    <span className="font-mono text-[10px] uppercase text-[var(--text-secondary)] block">
                      Impressions
                    </span>
                    <span className="font-mono font-bold text-sm text-[var(--text-primary)]">
                      {metrics.impressions}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-[12px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-center">
                    <span className="font-mono text-[10px] uppercase text-[var(--text-secondary)] block">
                      Clicks
                    </span>
                    <span className="font-mono font-bold text-sm text-[var(--text-primary)]">
                      {metrics.clicks}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-[12px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-center">
                    <span className="font-mono text-[10px] uppercase text-[var(--text-secondary)] block">
                      CTR
                    </span>
                    <span className="font-mono font-bold text-sm text-[var(--accent-red)]">
                      {metrics.ctr}%
                    </span>
                  </div>
                </div>

                {/* Mode Switch */}
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[14px] bg-[var(--bg-primary)] border border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => updateLocalSlotField(slot.slot_key, { ad_type: 'banner' })}
                    className={`py-2 px-3 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
                      slot.ad_type === 'banner'
                        ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Custom Image Banner
                  </button>
                  <button
                    type="button"
                    onClick={() => updateLocalSlotField(slot.slot_key, { ad_type: 'text' })}
                    className={`py-2 px-3 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
                      slot.ad_type === 'text'
                        ? 'bg-[var(--bg-surface-hover)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Text Advertisement
                  </button>
                </div>

                {slot.ad_type === 'unsupported_legacy' && (
                  <p className="text-[11px] font-medium text-[var(--accent-red)]">
                    Legacy HTML/script ad disabled for security. Choose Image Banner or Text Advertisement and save.
                  </p>
                )}

                {slot.ad_type === 'text' ? (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                        Headline
                      </label>
                      <input
                        type="text"
                        maxLength={120}
                        value={slot.text_ad?.headline || ''}
                        onChange={(e) =>
                          updateLocalSlotField(slot.slot_key, {
                            text_ad: { ...(slot.text_ad || {}), headline: e.target.value },
                          })
                        }
                        placeholder="Sponsored promotion headline"
                        className="w-full h-10 px-3.5 rounded-[14px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-red)]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                        Body Copy
                      </label>
                      <textarea
                        rows={3}
                        maxLength={280}
                        value={slot.text_ad?.body || ''}
                        onChange={(e) =>
                          updateLocalSlotField(slot.slot_key, {
                            text_ad: { ...(slot.text_ad || {}), body: e.target.value },
                          })
                        }
                        placeholder="Short plain-text description (no HTML or scripts)"
                        className="w-full p-3 rounded-[14px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-red)]"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                          Button Label (Optional)
                        </label>
                        <input
                          type="text"
                          maxLength={40}
                          value={slot.text_ad?.cta || ''}
                          onChange={(e) =>
                            updateLocalSlotField(slot.slot_key, {
                              text_ad: { ...(slot.text_ad || {}), cta: e.target.value },
                            })
                          }
                          placeholder="Learn more"
                          className="w-full h-10 px-3.5 rounded-[14px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-red)]"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                          Destination URL
                        </label>
                        <input
                          type="url"
                          value={slot.link_url}
                          onChange={(e) =>
                            updateLocalSlotField(slot.slot_key, { link_url: e.target.value })
                          }
                          placeholder="https://example.com"
                          className="w-full h-10 px-3.5 rounded-[14px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-red)]"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="px-3.5 py-2 rounded-[14px] bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--accent-red)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-2 cursor-pointer transition-colors">
                        <Upload className="w-3.5 h-3.5 text-[var(--accent-red)]" />
                        <span>
                          {uploadStatus === 'uploading' ? 'Uploading...' : 'Upload Banner Image'}
                        </span>
                        <input
                          type="file"
                          accept=".png,.jpg,.jpeg,.webp,.gif,.avif,image/png,image/jpeg,image/webp,image/gif,image/avif"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleBannerFileUpload(slot.slot_key, f);
                            e.target.value = '';
                          }}
                        />
                      </label>

                      {uploadStatus.startsWith('error:') && (
                        <span className="text-xs text-[var(--accent-red)]">
                          {uploadStatus.slice(6)}
                        </span>
                      )}
                      {uploadStatus === 'uploaded' && (
                        <span className="text-xs text-[var(--accent-red)] font-semibold">
                          Image uploaded
                        </span>
                      )}
                    </div>

                    {slot.image_url ? (
                      <div className="rounded-[12px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] p-2 space-y-2">
                        <img
                          src={slot.image_url}
                          alt={`${slot.label} preview`}
                          className="max-h-24 w-full object-contain mx-auto rounded"
                        />
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[var(--text-secondary)] px-1">
                          <span className="truncate">{slot.image_url}</span>
                          <button
                            type="button"
                            onClick={() => updateLocalSlotField(slot.slot_key, { image_url: '' })}
                            className="text-[var(--accent-red)] hover:underline shrink-0 cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-[12px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-primary)] py-4 text-center text-xs text-[var(--text-secondary)] flex items-center justify-center gap-2">
                        <ImageIcon className="w-4 h-4" />
                        <span>No banner image uploaded</span>
                      </div>
                    )}

                    <div className="space-y-1">
                      <label className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                        Destination URL
                      </label>
                      <input
                        type="url"
                        value={slot.link_url}
                        onChange={(e) =>
                          updateLocalSlotField(slot.slot_key, { link_url: e.target.value })
                        }
                        placeholder="https://example.com"
                        className="w-full h-10 px-3.5 rounded-[14px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder-[var(--text-secondary)] focus:outline-none focus:border-[var(--accent-red)]"
                      />
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-xs font-medium text-[var(--accent-red)]">
                    {saveStatus === 'saved' && (
                      <span className="inline-flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Saved
                      </span>
                    )}
                    {saveStatus.startsWith('error:') && saveStatus.slice(6)}
                  </span>
                  <button
                    type="button"
                    disabled={saveStatus === 'saving'}
                    onClick={() => handleSaveSlot(slot)}
                    className="px-4 py-2 rounded-[14px] bg-[var(--accent-red)] hover:bg-[var(--accent-red-hover)] text-[var(--accent-text)] font-display font-bold text-xs cursor-pointer disabled:opacity-60"
                  >
                    {saveStatus === 'saving' ? 'Saving...' : 'Save Slot'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ==================== TAB 3: SERVER & MAINTENANCE ==================== */}
      {activeTab === 'server' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Maintenance Mode Card */}
          <section className="rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--bg-surface-hover)] text-[var(--accent-red)] flex items-center justify-center shrink-0">
                  <Wrench className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display font-bold text-base text-[var(--text-primary)]">
                    Maintenance Mode
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Lock public routes with a custom message (/admin stays accessible)
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={maintenanceMode}
                onClick={() => setMaintenanceMode((v) => !v)}
                className={`relative w-11 h-6 rounded-[99px] transition-colors duration-150 cursor-pointer shrink-0 ${
                  maintenanceMode
                    ? 'bg-[var(--accent-red)]'
                    : 'bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)]'
                }`}
              >
                <span
                  style={{
                    transform: maintenanceMode ? 'translateX(20px)' : 'translateX(2px)',
                  }}
                  className="block w-5 h-5 rounded-full bg-white transition-transform duration-150"
                />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-secondary)] block">
                Maintenance Message
              </label>
              <textarea
                rows={4}
                value={maintenanceMsg}
                onChange={(e) => setMaintenanceMsg(e.target.value)}
                className="w-full p-3.5 rounded-[14px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-red)]"
              />
            </div>

            <div className="space-y-2">
              <button
                type="button"
                disabled={maintenanceFeedback === 'saving'}
                onClick={() =>
                  saveSitePatch(
                    {
                      maintenance_mode: maintenanceMode,
                      maintenance_message: maintenanceMsg,
                    },
                    setMaintenanceFeedback
                  )
                }
                className="w-full py-3 rounded-[14px] bg-[var(--accent-red)] hover:bg-[var(--accent-red-hover)] text-[var(--accent-text)] font-display font-bold text-sm cursor-pointer disabled:opacity-60"
              >
                {maintenanceFeedback === 'saving' ? 'Saving...' : 'Save Maintenance Settings'}
              </button>

              {maintenanceFeedback && maintenanceFeedback !== 'saving' && (
                <p
                  style={
                    maintenanceFeedback === 'Saved globally for all users'
                      ? { color: 'var(--status-live-text)' }
                      : undefined
                  }
                  className={`text-xs font-semibold text-center ${
                    maintenanceFeedback === 'Saved globally for all users'
                      ? ''
                      : 'text-[var(--accent-red)]'
                  }`}
                >
                  {maintenanceFeedback}
                </p>
              )}
            </div>
          </section>

          {/* Backend Server Switcher Card */}
          <section className="rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 space-y-5">
            <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] pb-4">
              <div className="w-10 h-10 rounded-[12px] bg-[var(--bg-surface-hover)] text-[var(--accent-red)] flex items-center justify-center shrink-0">
                <Server className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display font-bold text-base text-[var(--text-primary)]">
                  Precision Backend Switcher
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Switch live traffic between Google Cloud Run and Render
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                { id: 'render', label: 'Render', url: renderUrl, setUrl: setRenderUrl, placeholder: 'https://doom-pdf.onrender.com' },
                { id: 'cloudrun', label: 'Google Cloud Run', url: cloudrunUrl, setUrl: setCloudrunUrl, placeholder: 'https://doom-pdf-xyz.run.app' },
              ].map((backend) => {
                const isSelected = activeBackend === backend.id;
                const ping = pingResult[backend.id];
                return (
                  <div
                    key={backend.id}
                    onClick={() => setActiveBackend(backend.id)}
                    className={`p-3.5 rounded-[14px] border cursor-pointer space-y-3 transition-colors ${
                      isSelected
                        ? 'bg-[var(--bg-surface-hover)] border-[var(--accent-red)]'
                        : 'bg-[var(--bg-primary)] border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display font-bold text-sm text-[var(--text-primary)]">
                        {backend.label}
                      </span>
                      <span
                        className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded-[99px] ${
                          isSelected
                            ? 'bg-[var(--accent-red)] text-[var(--accent-text)] font-bold'
                            : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {isSelected ? 'Active' : 'Standby'}
                      </span>
                    </div>

                    <input
                      type="url"
                      value={backend.url}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => backend.setUrl(e.target.value)}
                      placeholder={backend.placeholder}
                      aria-label={`${backend.label} URL`}
                      className="w-full h-9 px-3 rounded-[10px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-red)]"
                    />

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePingBackend(backend.id, backend.url);
                        }}
                        className="px-2.5 py-1.5 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-red)] text-[11px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Activity className="w-3 h-3 text-[var(--accent-red)]" />
                        <span>{ping?.loading ? 'Pinging...' : 'Ping /health'}</span>
                      </button>

                      {ping && !ping.loading && (
                        <span
                          className={`font-mono text-[10px] font-semibold inline-flex items-center gap-1 ${
                            ping.ok ? 'text-[var(--text-primary)]' : 'text-[var(--accent-red)]'
                          }`}
                        >
                          {ping.ok && <Check className="w-3 h-3 text-[var(--accent-red)]" />}
                          <span>{ping.message}</span>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {siteConfig && (
              <div className="text-xs font-mono text-[var(--text-secondary)] bg-[var(--bg-primary)] border border-[var(--border-subtle)] rounded-[12px] px-3 py-2 truncate">
                Routing to: <span className="text-[var(--text-primary)]">{activeBackend === 'cloudrun' ? cloudrunUrl || renderUrl : renderUrl || cloudrunUrl}</span>
              </div>
            )}

            <div className="space-y-2">
              <button
                type="button"
                disabled={configFeedback === 'saving'}
                onClick={() =>
                  saveSitePatch(
                    {
                      active_backend: activeBackend,
                      cloudrun_url: cloudrunUrl,
                      render_url: renderUrl,
                    },
                    setConfigFeedback
                  )
                }
                className="w-full py-3 rounded-[14px] bg-[var(--accent-red)] hover:bg-[var(--accent-red-hover)] text-[var(--accent-text)] font-display font-bold text-sm cursor-pointer disabled:opacity-60"
              >
                {configFeedback === 'saving' ? 'Saving...' : 'Save Backend Settings'}
              </button>

              {configFeedback && configFeedback !== 'saving' && (
                <p
                  style={
                    configFeedback === 'Saved globally for all users'
                      ? { color: 'var(--status-live-text)' }
                      : undefined
                  }
                  className={`text-xs font-semibold text-center ${
                    configFeedback === 'Saved globally for all users'
                      ? ''
                      : 'text-[var(--accent-red)]'
                  }`}
                >
                  {configFeedback}
                </p>
              )}
            </div>
          </section>

          {/* Per-Tool Availability Controls */}
          <section className="lg:col-span-2 rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-5 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-[12px] bg-[var(--bg-surface-hover)] text-[var(--accent-red)] flex items-center justify-center shrink-0">
                  <Wrench className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display font-bold text-base text-[var(--text-primary)]">
                    Tool Controls
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Disable individual tools for public users while keeping live admin preview enabled
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-[99px] bg-[var(--bg-primary)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                  {TOOLS_REGISTRY.length} tools · {disabledTools.length} hidden
                </span>
                {disabledTools.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDisabledTools([]);
                      setToolConfigFeedback('');
                    }}
                    className="h-7 px-3 rounded-[99px] bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] hover:border-[var(--accent-red)] text-[11px] font-semibold text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    Enable All
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {TOOLS_REGISTRY.map((tool) => {
                const toolKey = normalizeToolKey(tool.slug || tool.id);
                const isDisabled = disabledTools.includes(toolKey);
                const isPublicLive = !isDisabled;

                return (
                  <div
                    key={tool.id}
                    className={`p-3.5 rounded-[14px] border flex flex-col justify-between gap-3 transition-colors ${
                      isDisabled
                        ? 'bg-[var(--bg-primary)] border-[var(--accent-red)]/45'
                        : 'bg-[var(--bg-primary)] border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-[10px] bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)] text-[var(--accent-red)] flex items-center justify-center shrink-0">
                          <ToolIcon name={tool.icon} className="w-4 h-4" strokeWidth={1.75} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-display font-bold text-sm text-[var(--text-primary)] truncate">
                              {tool.title}
                            </h3>
                            {tool.serverPowered && (
                              <span className="font-mono text-[9px] uppercase px-1.5 py-0.5 rounded-[99px] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                                Server
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[11px] text-[var(--text-secondary)] block truncate">
                            /{tool.slug}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={isPublicLive}
                        aria-label={`Toggle ${tool.title} public availability`}
                        title={isPublicLive ? 'Public (Live) — click to disable' : 'Maintenance (Hidden) — click to enable'}
                        onClick={() => handleToggleTool(toolKey)}
                        className={`relative w-11 h-6 rounded-[99px] transition-colors duration-150 cursor-pointer shrink-0 ${
                          isPublicLive
                            ? 'bg-[var(--accent-red)]'
                            : 'bg-[var(--bg-surface-hover)] border border-[var(--border-subtle)]'
                        }`}
                      >
                        <span
                          style={{
                            transform: isPublicLive ? 'translateX(20px)' : 'translateX(2px)',
                          }}
                          className="block w-5 h-5 rounded-full bg-white transition-transform duration-150"
                        />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]/70">
                      {isPublicLive ? (
                        <span
                          style={{
                            backgroundColor: 'var(--status-live-bg)',
                            borderColor: 'var(--status-live-border)',
                            color: 'var(--status-live-text)',
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[99px] border font-mono text-[10px] font-semibold uppercase tracking-wider"
                        >
                          <span
                            style={{ backgroundColor: 'var(--status-live-text)' }}
                            className="w-1.5 h-1.5 rounded-full"
                          />
                          <span>Public (Live)</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[99px] bg-[var(--accent-red)]/12 border border-[var(--accent-red)]/40 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-red)]">
                          <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-red)]" />
                          <span>Maintenance (Hidden)</span>
                        </span>
                      )}

                      <Link
                        to={`/${tool.slug}`}
                        className="font-mono text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--accent-red)] transition-colors"
                      >
                        Open Tool to Test →
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)]">
              <div className="text-xs font-medium min-h-[18px]">
                {toolConfigFeedback && toolConfigFeedback !== 'saving' ? (
                  <span
                    style={
                      toolConfigFeedback === 'Saved globally for all users'
                        ? { color: 'var(--status-live-text)' }
                        : undefined
                    }
                    className={`font-semibold ${
                      toolConfigFeedback === 'Saved globally for all users'
                        ? ''
                        : 'text-[var(--accent-red)]'
                    }`}
                  >
                    {toolConfigFeedback}
                  </span>
                ) : hasUnsavedToolChanges ? (
                  <span className="text-[var(--accent-red)] font-semibold">
                    Unsaved changes — click Save Tool Settings to apply publicly.
                  </span>
                ) : (
                  <span className="text-[var(--text-secondary)]">
                    All tool availability changes are synced.
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={toolConfigFeedback === 'saving'}
                onClick={handleSaveToolSettings}
                className="sm:w-auto w-full px-6 py-3 rounded-[14px] bg-[var(--accent-red)] hover:bg-[var(--accent-red-hover)] text-[var(--accent-text)] font-display font-bold text-sm cursor-pointer disabled:opacity-60 transition-colors"
              >
                {toolConfigFeedback === 'saving' ? 'Saving...' : 'Save Tool Settings'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
