import { createClient } from '@supabase/supabase-js';
import { APP_CONFIG } from '../config/appConfig';

const SUPABASE_URL = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const SUPABASE_ANON_KEY = String(import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

function noStoreFetch(input, init = {}) {
  return fetch(input, { ...init, cache: 'no-store' });
}

export const supabase = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { fetch: noStoreFetch },
    })
  : null;

/**
 * Verify both VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are configured.
 */
export function isSupabaseConnected() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY && supabase);
}

export const SERVER_ENGINE_TOOLS = new Set([
  'word-to-pdf',
  'pdf-to-word',
  'ppt-to-pdf',
  'ppt_to_pdf',
  'edit-pdf',
]);

export const AD_SLOT_DEFINITIONS = [
  { key: 'home_banner', label: 'Home Banner', placement: 'Below tool grid on Home' },
  { key: 'tool_top', label: 'Tool Top Banner', placement: 'Above upload dropzone on tool pages' },
  { key: 'result_banner', label: 'Result Banner', placement: 'Below conversion / download card' },
  { key: 'editor_bottom', label: 'Editor Bottom Banner', placement: 'Bottom of PDF Editor workspace' },
];

const SITE_CONFIG_STORAGE_KEY = 'doom_admin_site_config';
const AD_SLOTS_STORAGE_KEY = 'doom_admin_ad_slots';
const TELEMETRY_STORAGE_KEY = 'doom_admin_telemetry_events';
const SESSION_STORAGE_KEY = 'doom_anon_session_id';
export const ADMIN_AUTH_KEY = 'doom_admin_authenticated';

export function normalizeBackendUrl(rawUrl) {
  const cleaned = String(rawUrl || '').trim().replace(/\/+$/, '');
  return cleaned;
}

function isLoopbackBackendUrl(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(normalizeBackendUrl(url));
}

function isRunningOnLocalHost() {
  if (typeof window === 'undefined' || !window.location?.hostname) return true;
  return /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(window.location.hostname);
}

const FALLBACK_RENDER_URL = normalizeBackendUrl(
  import.meta.env.VITE_API_URL || APP_CONFIG?.apiUrl || 'https://doom-pdf.onrender.com'
);

export const DEFAULT_SITE_CONFIG = {
  id: 1,
  maintenance_mode: false,
  maintenance_message:
    'DOOM PDF is undergoing brief scheduled upgrades. Back online momentarily.',
  disabled_tools: [],
  active_backend: 'render',
  cloudrun_url: '',
  render_url: FALLBACK_RENDER_URL,
};

function buildDefaultAdSlots() {
  return AD_SLOT_DEFINITIONS.map((def) => ({
    slot_key: def.key,
    label: def.label,
    placement: def.placement,
    enabled: false,
    ad_type: 'banner',
    image_url: '',
    link_url: '',
    script_code: '',
    impressions: 0,
    clicks: 0,
  }));
}

let cachedSiteConfig = isSupabaseConnected()
  ? normalizeSiteConfig(DEFAULT_SITE_CONFIG)
  : normalizeSiteConfig(readLocalJson(SITE_CONFIG_STORAGE_KEY));
let cachedAdSlots = normalizeAdSlotsList(readLocalJson(AD_SLOTS_STORAGE_KEY));
let lastSupabaseSyncError = null;

const siteConfigListeners = new Set();
const adSlotsListeners = new Set();
const adminSessionListeners = new Set();
const syncStatusListeners = new Set();

function readLocalJson(key) {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocalJson(key, value) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore localStorage quota / private browsing errors
  }
}

export function normalizeToolKey(toolKey) {
  const cleaned = String(toolKey || '')
    .trim()
    .replace(/^\/+/, '')
    .toLowerCase();
  if (!cleaned) return '';
  if (cleaned === 'ppt_to_pdf') return 'ppt-to-pdf';
  return cleaned;
}

function normalizeDisabledTools(rawList) {
  let parsed = rawList;
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      parsed = parsed
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set();
  const normalized = [];
  for (const item of parsed) {
    const key = normalizeToolKey(item);
    if (key && !seen.has(key)) {
      seen.add(key);
      normalized.push(key);
    }
  }
  return normalized;
}

function normalizeSiteConfig(raw) {
  const merged = { ...DEFAULT_SITE_CONFIG, ...(raw || {}) };
  merged.active_backend = merged.active_backend === 'cloudrun' ? 'cloudrun' : 'render';
  merged.cloudrun_url = normalizeBackendUrl(merged.cloudrun_url);
  merged.render_url = normalizeBackendUrl(merged.render_url);
  merged.maintenance_mode = Boolean(merged.maintenance_mode);
  merged.maintenance_message =
    String(merged.maintenance_message || '').trim() || DEFAULT_SITE_CONFIG.maintenance_message;
  merged.disabled_tools = normalizeDisabledTools(merged.disabled_tools);
  return merged;
}

function normalizeAdSlotsList(rawList) {
  const byKey = new Map();
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (item?.slot_key) {
        byKey.set(item.slot_key, item);
      }
    }
  }
  return buildDefaultAdSlots().map((def) => {
    const existing = byKey.get(def.slot_key);
    if (!existing) return def;
    return {
      ...def,
      ...existing,
      slot_key: def.slot_key,
      label: def.label,
      placement: def.placement,
      enabled: Boolean(existing.enabled),
      ad_type: existing.ad_type === 'script' ? 'script' : 'banner',
      image_url: existing.image_url || '',
      link_url: existing.link_url || '',
      script_code: existing.script_code || '',
      impressions: Number(existing.impressions) || 0,
      clicks: Number(existing.clicks) || 0,
    };
  });
}

function notifySiteConfigListeners(config) {
  siteConfigListeners.forEach((cb) => {
    try {
      cb(config);
    } catch {
      // Ignore subscriber errors
    }
  });
}

function notifyAdSlotsListeners(slots) {
  adSlotsListeners.forEach((cb) => {
    try {
      cb(slots);
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function getSupabaseSyncStatus() {
  const connected = isSupabaseConnected();
  return {
    connected,
    error: lastSupabaseSyncError,
    isGlobalSyncActive: connected && !lastSupabaseSyncError,
  };
}

function setSupabaseSyncError(message) {
  const normalized = message ? String(message) : null;
  if (lastSupabaseSyncError === normalized) return;
  lastSupabaseSyncError = normalized;
  const status = getSupabaseSyncStatus();
  syncStatusListeners.forEach((cb) => {
    try {
      cb(status);
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribeSupabaseSyncStatus(callback) {
  syncStatusListeners.add(callback);
  return () => syncStatusListeners.delete(callback);
}

export function subscribeSiteConfig(callback) {
  siteConfigListeners.add(callback);
  return () => siteConfigListeners.delete(callback);
}

export function subscribeAdSlots(callback) {
  adSlotsListeners.add(callback);
  return () => adSlotsListeners.delete(callback);
}

/**
 * Return true when an admin session flag is active in sessionStorage.
 */
export function isAdminSession() {
  if (typeof sessionStorage === 'undefined') return false;
  try {
    const flag = sessionStorage.getItem(ADMIN_AUTH_KEY);
    return flag === '1' || flag === 'true';
  } catch {
    return false;
  }
}

export function setAdminSession(authenticated) {
  const enabled = Boolean(authenticated);
  if (typeof sessionStorage !== 'undefined') {
    try {
      if (enabled) {
        sessionStorage.setItem(ADMIN_AUTH_KEY, '1');
      } else {
        sessionStorage.removeItem(ADMIN_AUTH_KEY);
      }
    } catch {
      // Ignore sessionStorage access restrictions
    }
  }
  adminSessionListeners.forEach((cb) => {
    try {
      cb(enabled);
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribeAdminSession(callback) {
  adminSessionListeners.add(callback);
  return () => adminSessionListeners.delete(callback);
}

/**
 * Check whether a tool key/slug is marked disabled in site_config.
 */
export function isToolDisabled(toolKey, config = null) {
  const normalizedTarget = normalizeToolKey(toolKey);
  if (!normalizedTarget) return false;
  const effectiveConfig = config || cachedSiteConfig;
  return normalizeDisabledTools(effectiveConfig?.disabled_tools).includes(normalizedTarget);
}

export function getCachedSiteConfig() {
  return cachedSiteConfig;
}

export function getCachedAdSlots() {
  return cachedAdSlots;
}

/**
 * Dynamically resolve the active backend base URL from site_config,
 * falling back to VITE_API_URL / Render default when empty.
 */
export function getActiveBackendUrl(configOverride = null) {
  const cfg = normalizeSiteConfig(configOverride || cachedSiteConfig);
  const allowLoopback = isRunningOnLocalHost();
  const sanitizeForOrigin = (candidateUrl) => {
    const normalized = normalizeBackendUrl(candidateUrl);
    if (!normalized) return '';
    if (!allowLoopback && isLoopbackBackendUrl(normalized)) return '';
    return normalized;
  };

  const chosen = cfg.active_backend === 'cloudrun' ? cfg.cloudrun_url : cfg.render_url;
  const normalizedChosen = sanitizeForOrigin(chosen);
  if (normalizedChosen) return normalizedChosen;

  const secondary = sanitizeForOrigin(
    cfg.active_backend === 'cloudrun' ? cfg.render_url : cfg.cloudrun_url
  );
  if (secondary) return secondary;

  return FALLBACK_RENDER_URL;
}

export function getAnonymousSessionId() {
  if (typeof localStorage === 'undefined') return 'anon-ssr';
  try {
    let existing = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!existing) {
      existing =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(SESSION_STORAGE_KEY, existing);
    }
    return existing;
  } catch {
    return `sess_${Date.now().toString(36)}`;
  }
}

export function getDeviceType() {
  if (typeof window === 'undefined') return 'desktop';
  return window.innerWidth < 768 ? 'mobile' : 'desktop';
}

/**
 * Load site_config fresh from Supabase whenever connected; use localStorage only in local-only mode.
 */
export async function getSiteConfig() {
  if (isSupabaseConnected()) {
    try {
      const { data, error } = await supabase
        .from('site_config')
        .select('*')
        .eq('id', 1)
        .single();

      if (error) {
        if (error.code === 'PGRST116') {
          // Row id=1 not yet inserted; treat as healthy connection with default config.
          setSupabaseSyncError(null);
          const defaults = normalizeSiteConfig(DEFAULT_SITE_CONFIG);
          cachedSiteConfig = defaults;
          notifySiteConfigListeners(defaults);
          return defaults;
        }
        setSupabaseSyncError(error.message || 'Failed to read site_config from Supabase.');
        throw error;
      }

      setSupabaseSyncError(null);
      const normalized = normalizeSiteConfig(data);
      cachedSiteConfig = normalized;
      writeLocalJson(SITE_CONFIG_STORAGE_KEY, normalized);
      notifySiteConfigListeners(normalized);
      return normalized;
    } catch (err) {
      setSupabaseSyncError(err?.message || 'Failed to read site_config from Supabase.');
      throw err;
    }
  }

  const localCfg = normalizeSiteConfig(readLocalJson(SITE_CONFIG_STORAGE_KEY));
  cachedSiteConfig = localCfg;
  writeLocalJson(SITE_CONFIG_STORAGE_KEY, localCfg);
  notifySiteConfigListeners(localCfg);
  return localCfg;
}

/**
 * Persist site_config patch to Supabase explicitly (throws on Supabase errors) or localStorage in local-only mode.
 */
export async function updateSiteConfig(patch) {
  const cleanPatch = patch && typeof patch === 'object' ? patch : {};
  let current;
  try {
    current = await getSiteConfig();
  } catch {
    current = normalizeSiteConfig(cachedSiteConfig);
  }

  const next = normalizeSiteConfig({ ...current, ...cleanPatch, id: 1 });

  if (isSupabaseConnected()) {
    const basePayload = {
      maintenance_mode: next.maintenance_mode,
      maintenance_message: next.maintenance_message,
      active_backend: next.active_backend,
      cloudrun_url: next.cloudrun_url,
      render_url: next.render_url,
      ...cleanPatch,
      id: 1,
      updated_at: new Date().toISOString(),
    };
    const fullPayload = {
      ...basePayload,
      disabled_tools: next.disabled_tools,
    };

    try {
      let { data, error } = await supabase
        .from('site_config')
        .upsert(fullPayload, { onConflict: 'id' })
        .select()
        .single();

      const errMsg = String(error?.message || '');
      const missingDisabledToolsColumn =
        Boolean(error) && /disabled_tools/i.test(errMsg) && /(column|schema cache)/i.test(errMsg);

      if (missingDisabledToolsColumn && !('disabled_tools' in cleanPatch)) {
        // Keep maintenance/backend saves working if disabled_tools column has not been migrated yet.
        const fallbackPayload = { ...basePayload };
        delete fallbackPayload.disabled_tools;
        ({ data, error } = await supabase
          .from('site_config')
          .upsert(fallbackPayload, { onConflict: 'id' })
          .select()
          .single());
      } else if (missingDisabledToolsColumn) {
        const msg =
          "Supabase site_config is missing the disabled_tools column. Run: ALTER TABLE site_config ADD COLUMN IF NOT EXISTS disabled_tools jsonb NOT NULL DEFAULT '[]'::jsonb;";
        setSupabaseSyncError(msg);
        throw new Error(msg);
      }

      if (error) {
        setSupabaseSyncError(error.message || 'Failed to update site_config in Supabase.');
        throw error;
      }

      setSupabaseSyncError(null);
      const saved = normalizeSiteConfig(data || next);
      cachedSiteConfig = saved;
      writeLocalJson(SITE_CONFIG_STORAGE_KEY, saved);
      notifySiteConfigListeners(saved);
      return saved;
    } catch (err) {
      setSupabaseSyncError(err?.message || 'Failed to update site_config in Supabase.');
      throw err;
    }
  }

  // Local-only fallback when Supabase env vars are absent
  cachedSiteConfig = next;
  writeLocalJson(SITE_CONFIG_STORAGE_KEY, next);
  notifySiteConfigListeners(next);
  return next;
}

/**
 * Fetch all 4 ad slots from Supabase with localStorage fallback.
 */
export async function getAdSlots() {
  if (supabase) {
    try {
      const { data, error } = await supabase.from('ad_slots').select('*');
      if (!error && Array.isArray(data)) {
        const normalized = normalizeAdSlotsList(data);
        cachedAdSlots = normalized;
        writeLocalJson(AD_SLOTS_STORAGE_KEY, normalized);
        notifyAdSlotsListeners(normalized);
        return normalized;
      }
    } catch {
      // Fall back to local cache gracefully
    }
  }

  const localSlots = normalizeAdSlotsList(readLocalJson(AD_SLOTS_STORAGE_KEY));
  cachedAdSlots = localSlots;
  writeLocalJson(AD_SLOTS_STORAGE_KEY, localSlots);
  notifyAdSlotsListeners(localSlots);
  return localSlots;
}

/**
 * Save updates for a specific ad slot (upsert by slot_key).
 */
export async function updateAdSlot(slotKey, patch) {
  const baseList = cachedAdSlots.length ? cachedAdSlots : await getAdSlots();
  const nextList = baseList.map((slot) =>
    slot.slot_key === slotKey
      ? {
          ...slot,
          ...patch,
          slot_key: slotKey,
          enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : slot.enabled,
          ad_type: (patch.ad_type || slot.ad_type) === 'script' ? 'script' : 'banner',
        }
      : slot
  );
  const updatedSlot = nextList.find((s) => s.slot_key === slotKey);
  if (!updatedSlot) {
    throw new Error(`Unknown ad slot: ${slotKey}`);
  }

  cachedAdSlots = nextList;
  writeLocalJson(AD_SLOTS_STORAGE_KEY, nextList);
  notifyAdSlotsListeners(nextList);

  if (supabase) {
    const { data, error } = await supabase
      .from('ad_slots')
      .upsert(
        {
          slot_key: updatedSlot.slot_key,
          enabled: updatedSlot.enabled,
          ad_type: updatedSlot.ad_type,
          image_url: updatedSlot.image_url,
          link_url: updatedSlot.link_url,
          script_code: updatedSlot.script_code,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'slot_key' }
      )
      .select()
      .maybeSingle();

    if (error) {
      throw new Error(error.message || `Failed to save ad slot "${slotKey}" in Supabase.`);
    }
    if (data) {
      const merged = normalizeAdSlotsList(
        nextList.map((s) => (s.slot_key === slotKey ? { ...s, ...data } : s))
      );
      cachedAdSlots = merged;
      writeLocalJson(AD_SLOTS_STORAGE_KEY, merged);
      notifyAdSlotsListeners(merged);
      return merged.find((s) => s.slot_key === slotKey);
    }
  }

  return updatedSlot;
}

/**
 * Upload an ad banner image to Supabase Storage bucket `ad-banners`
 * (`${slotKey}-${Date.now()}.${ext}`) and persist getPublicUrl() to ad_slots.image_url.
 */
export async function uploadAdBanner(slotKey, file) {
  if (!file) throw new Error('No image file selected.');
  const ext = (file.name?.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const filePath = `${slotKey}-${Date.now()}.${ext}`;

  if (supabase) {
    const { error: uploadErr } = await supabase.storage
      .from('ad-banners')
      .upload(filePath, file, {
        cacheControl: '3600',
        upsert: true,
        contentType: file.type || undefined,
      });

    if (uploadErr) {
      throw new Error(uploadErr.message || 'Failed to upload banner to Supabase Storage.');
    }

    const { data: urlData } = supabase.storage.from('ad-banners').getPublicUrl(filePath);
    const publicUrl = urlData?.publicUrl;
    if (!publicUrl) {
      throw new Error('Could not resolve public URL for uploaded banner.');
    }

    await updateAdSlot(slotKey, { image_url: publicUrl, ad_type: 'banner' });
    return publicUrl;
  }

  // Local fallback preview data URL when Supabase env vars are absent
  if (file.size > 1500 * 1024) {
    throw new Error('Local fallback banner preview supports images up to 1.5 MB when Supabase is unconfigured.');
  }

  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  await updateAdSlot(slotKey, { image_url: dataUrl, ad_type: 'banner' });
  return dataUrl;
}

/**
 * Non-blocking anonymous telemetry logger for page views, tool runs, and ad events.
 */
export function trackEvent({
  event_type,
  page_path = typeof window !== 'undefined' ? window.location.pathname : '/',
  tool_name = null,
  status = null,
  duration_ms = null,
} = {}) {
  if (!event_type) return;

  const entry = {
    event_type,
    page_path,
    tool_name: tool_name || null,
    status: status || null,
    duration_ms: typeof duration_ms === 'number' && Number.isFinite(duration_ms) ? Math.round(duration_ms) : null,
    session_id: getAnonymousSessionId(),
    device_type: getDeviceType(),
    created_at: new Date().toISOString(),
  };

  // Persist compact rolling log locally so local/fallback analytics work immediately
  try {
    const existing = readLocalJson(TELEMETRY_STORAGE_KEY);
    const list = Array.isArray(existing) ? existing : [];
    list.push(entry);
    if (list.length > 2000) {
      list.splice(0, list.length - 2000);
    }
    writeLocalJson(TELEMETRY_STORAGE_KEY, list);
  } catch {
    // Ignore local logging failures
  }

  // Also update ad counter cache immediately
  if ((event_type === 'ad_impression' || event_type === 'ad_click') && tool_name) {
    const field = event_type === 'ad_click' ? 'clicks' : 'impressions';
    cachedAdSlots = cachedAdSlots.map((slot) =>
      slot.slot_key === tool_name ? { ...slot, [field]: (Number(slot[field]) || 0) + 1 } : slot
    );
    writeLocalJson(AD_SLOTS_STORAGE_KEY, cachedAdSlots);
    notifyAdSlotsListeners(cachedAdSlots);
  }

  if (supabase) {
    Promise.resolve()
      .then(() => supabase.from('analytics_events').insert(entry))
      .catch(() => {
        // Non-blocking: never interrupt PDF workflows
      });
  }
}

/**
 * Load analytics events for the Pro Analytics dashboard & Ad CTR calculation.
 */
export async function getAnalyticsEvents() {
  if (supabase) {
    try {
      const { data, error } = await supabase
        .from('analytics_events')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(10000);

      if (!error && Array.isArray(data)) {
        return data;
      }
    } catch {
      // Fall back to local log gracefully
    }
  }

  const localEvents = readLocalJson(TELEMETRY_STORAGE_KEY);
  return Array.isArray(localEvents) ? [...localEvents].reverse() : [];
}
