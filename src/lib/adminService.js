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

const ALLOWED_BANNER_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);
const ALLOWED_BANNER_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif']);
const MAX_BANNER_UPLOAD_BYTES = 5 * 1024 * 1024;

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
    text_ad: { headline: '', body: '', cta: '' },
    impressions: 0,
    clicks: 0,
  }));
}

let cachedSiteConfig = isSupabaseConnected()
  ? normalizeSiteConfig(DEFAULT_SITE_CONFIG)
  : normalizeSiteConfig(readLocalJson(SITE_CONFIG_STORAGE_KEY));
let cachedAdSlots = normalizeAdSlotsList(readLocalJson(AD_SLOTS_STORAGE_KEY));
let lastSupabaseSyncError = null;
let cachedAdminAuthState = {
  checked: !isSupabaseConnected(),
  isAdmin: false,
  user: null,
};

const siteConfigListeners = new Set();
const adSlotsListeners = new Set();
const adminAuthListeners = new Set();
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

export function sanitizeHttpUrl(rawUrl) {
  const cleaned = String(rawUrl || '').trim();
  if (!cleaned) return '';
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Reject malformed or dangerous URL schemes (e.g. javascript:, data:)
  }
  return '';
}

function parseStructuredTextAd(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') {
    return { headline: '', body: '', cta: '' };
  }
  const trimmed = rawValue.trim();
  if (!trimmed.startsWith('{')) {
    // Ignore legacy raw HTML/script payloads rather than executing or parsing markup
    return { headline: '', body: '', cta: '' };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object' || parsed.format !== 'text_v1') {
      return { headline: '', body: '', cta: '' };
    }
    return {
      headline: String(parsed.headline || '').trim().slice(0, 120),
      body: String(parsed.body || '').trim().slice(0, 280),
      cta: String(parsed.cta || '').trim().slice(0, 40),
    };
  } catch {
    return { headline: '', body: '', cta: '' };
  }
}

function serializeStructuredTextAd(textAd) {
  const headline = String(textAd?.headline || '').trim().slice(0, 120);
  const body = String(textAd?.body || '').trim().slice(0, 280);
  const cta = String(textAd?.cta || '').trim().slice(0, 40);
  return JSON.stringify({
    format: 'text_v1',
    headline,
    body,
    cta,
  });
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
    const textAd = parseStructuredTextAd(existing.script_code);
    const normalizedType =
      existing.ad_type === 'text'
        ? 'text'
        : existing.ad_type === 'banner'
          ? 'banner'
          : 'unsupported_legacy';
    return {
      slot_key: def.slot_key,
      label: def.label,
      placement: def.placement,
      enabled: Boolean(existing.enabled),
      ad_type: normalizedType,
      image_url: sanitizeHttpUrl(existing.image_url),
      link_url: sanitizeHttpUrl(existing.link_url),
      text_ad: textAd,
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
 * Verify admin privileges using Supabase server-controlled app_metadata claims.
 */
export function isAdminUser(user) {
  if (!user || typeof user !== 'object') return false;
  const appMeta = user.app_metadata;
  if (!appMeta || typeof appMeta !== 'object') return false;
  if (appMeta.role === 'admin' || appMeta.is_admin === true) return true;
  if (Array.isArray(appMeta.roles) && appMeta.roles.includes('admin')) return true;
  return false;
}

function updateAdminAuthState(nextState) {
  cachedAdminAuthState = {
    checked: Boolean(nextState.checked),
    isAdmin: Boolean(nextState.isAdmin),
    user: nextState.user || null,
  };
  adminAuthListeners.forEach((cb) => {
    try {
      cb(cachedAdminAuthState);
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function getAdminAuthState() {
  return cachedAdminAuthState;
}

export function subscribeAdminAuth(callback) {
  adminAuthListeners.add(callback);
  return () => adminAuthListeners.delete(callback);
}

/**
 * Validate the current session against Supabase Auth server (never trusts client storage flags).
 */
export async function verifyAdminSession() {
  if (!isSupabaseConnected()) {
    const unconfigured = { checked: true, isAdmin: false, user: null };
    updateAdminAuthState(unconfigured);
    return unconfigured;
  }

  try {
    const { data, error } = await supabase.auth.getUser();
    const user = !error ? data?.user : null;
    const isAdmin = Boolean(user && isAdminUser(user));
    const verified = { checked: true, isAdmin, user: isAdmin ? user : null };
    updateAdminAuthState(verified);
    return verified;
  } catch {
    const failed = { checked: true, isAdmin: false, user: null };
    updateAdminAuthState(failed);
    return failed;
  }
}

export async function signInAdmin({ email, password }) {
  if (!isSupabaseConnected()) {
    throw new Error(
      'Supabase Auth is required. Configure VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
    );
  }
  const cleanEmail = String(email || '').trim();
  const rawPassword = String(password || '');
  if (!cleanEmail || !rawPassword) {
    throw new Error('Email and password are required.');
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password: rawPassword,
  });
  if (error) {
    throw new Error(error.message || 'Authentication failed.');
  }

  const { data: userData, error: userErr } = await supabase.auth.getUser();
  const verifiedUser = userData?.user || data?.user || null;
  if (userErr || !verifiedUser || !isAdminUser(verifiedUser)) {
    await supabase.auth.signOut().catch(() => {});
    updateAdminAuthState({ checked: true, isAdmin: false, user: null });
    throw new Error(
      "Access denied: Account lacks server-assigned admin role (app_metadata.role = 'admin')."
    );
  }

  const authState = { checked: true, isAdmin: true, user: verifiedUser };
  updateAdminAuthState(authState);
  return authState;
}

export async function signOutAdmin() {
  if (isSupabaseConnected()) {
    await supabase.auth.signOut().catch(() => {});
  }
  updateAdminAuthState({ checked: true, isAdmin: false, user: null });
}

async function requireVerifiedAdmin() {
  if (!isSupabaseConnected()) {
    throw new Error(
      'Supabase Auth is not configured. Admin operations are disabled in unauthenticated mode.'
    );
  }
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) {
    updateAdminAuthState({ checked: true, isAdmin: false, user: null });
    throw new Error('Authentication required. Please sign in as an administrator.');
  }
  if (!isAdminUser(data.user)) {
    updateAdminAuthState({ checked: true, isAdmin: false, user: null });
    throw new Error('Forbidden: Administrator privileges are required.');
  }
  return data.user;
}

if (isSupabaseConnected()) {
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      updateAdminAuthState({ checked: true, isAdmin: false, user: null });
      return;
    }
    if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
      verifyAdminSession().catch(() => {});
    }
  });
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
 * Persist site_config patch to Supabase after verifying admin authorization.
 */
export async function updateSiteConfig(patch) {
  await requireVerifiedAdmin();

  const cleanPatch = patch && typeof patch === 'object' ? patch : {};
  let current;
  try {
    current = await getSiteConfig();
  } catch {
    current = normalizeSiteConfig(cachedSiteConfig);
  }

  const next = normalizeSiteConfig({ ...current, ...cleanPatch, id: 1 });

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
 * Save updates for a specific ad slot (upsert by slot_key) with verified admin auth and safe structured fields.
 */
export async function updateAdSlot(slotKey, patch) {
  await requireVerifiedAdmin();

  const baseList = cachedAdSlots.length ? cachedAdSlots : await getAdSlots();
  const existing = baseList.find((s) => s.slot_key === slotKey);
  if (!existing) {
    throw new Error(`Unknown ad slot: ${slotKey}`);
  }

  const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled;
  const requestedType = patch.ad_type !== undefined ? patch.ad_type : existing.ad_type;
  const nextAdType = requestedType === 'text' ? 'text' : 'banner';

  const rawLinkUrl = patch.link_url !== undefined ? patch.link_url : existing.link_url;
  const trimmedLinkUrl = String(rawLinkUrl || '').trim();
  const safeLinkUrl = trimmedLinkUrl ? sanitizeHttpUrl(trimmedLinkUrl) : '';
  if (trimmedLinkUrl && !safeLinkUrl) {
    throw new Error('Destination URL must start with https:// or http://.');
  }

  let safeImageUrl = '';
  let serializedTextPayload = '';

  if (nextAdType === 'banner') {
    const rawImageUrl = patch.image_url !== undefined ? patch.image_url : existing.image_url;
    const trimmedImageUrl = String(rawImageUrl || '').trim();
    safeImageUrl = trimmedImageUrl ? sanitizeHttpUrl(trimmedImageUrl) : '';
    if (trimmedImageUrl && !safeImageUrl) {
      throw new Error('Banner image URL must use https:// or http://.');
    }
  } else {
    const candidateText = patch.text_ad !== undefined ? patch.text_ad : existing.text_ad;
    serializedTextPayload = serializeStructuredTextAd(candidateText);
  }

  const { data, error } = await supabase
    .from('ad_slots')
    .upsert(
      {
        slot_key: slotKey,
        enabled: nextEnabled,
        ad_type: nextAdType,
        image_url: safeImageUrl,
        link_url: safeLinkUrl,
        script_code: serializedTextPayload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'slot_key' }
    )
    .select()
    .maybeSingle();

  if (error) {
    throw new Error(error.message || `Failed to save ad slot "${slotKey}" in Supabase.`);
  }

  const normalizedUpdated = normalizeAdSlotsList(
    baseList.map((slot) =>
      slot.slot_key === slotKey
        ? {
            ...slot,
            ...(data || {}),
            enabled: nextEnabled,
            ad_type: nextAdType,
            image_url: safeImageUrl,
            link_url: safeLinkUrl,
            script_code: serializedTextPayload,
          }
        : slot
    )
  );
  cachedAdSlots = normalizedUpdated;
  writeLocalJson(AD_SLOTS_STORAGE_KEY, normalizedUpdated);
  notifyAdSlotsListeners(normalizedUpdated);
  return normalizedUpdated.find((s) => s.slot_key === slotKey);
}

/**
 * Upload an ad banner raster image to Supabase Storage bucket `ad-banners`
 * after verifying admin auth and strict file validation.
 */
export async function uploadAdBanner(slotKey, file) {
  await requireVerifiedAdmin();
  if (!file) throw new Error('No image file selected.');

  const ext = (file.name?.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const mime = String(file.type || '').toLowerCase();
  if (!ALLOWED_BANNER_EXTENSIONS.has(ext) || !ALLOWED_BANNER_MIME_TYPES.has(mime)) {
    throw new Error('Only PNG, JPG, WebP, GIF, or AVIF raster images are allowed.');
  }
  if (file.size > MAX_BANNER_UPLOAD_BYTES) {
    throw new Error('Banner image must be 5 MB or smaller.');
  }

  const filePath = `${slotKey}-${Date.now()}.${ext}`;
  const { error: uploadErr } = await supabase.storage
    .from('ad-banners')
    .upload(filePath, file, {
      cacheControl: '3600',
      upsert: true,
      contentType: mime,
    });

  if (uploadErr) {
    throw new Error(uploadErr.message || 'Failed to upload banner to Supabase Storage.');
  }

  const { data: urlData } = supabase.storage.from('ad-banners').getPublicUrl(filePath);
  const publicUrl = sanitizeHttpUrl(urlData?.publicUrl);
  if (!publicUrl) {
    throw new Error('Could not resolve valid public URL for uploaded banner.');
  }

  await updateAdSlot(slotKey, { image_url: publicUrl, ad_type: 'banner' });
  return publicUrl;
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
 * Load analytics events for authenticated admins only.
 */
export async function getAnalyticsEvents() {
  await requireVerifiedAdmin();
  const { data, error } = await supabase
    .from('analytics_events')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(10000);

  if (error) {
    throw new Error(error.message || 'Failed to load analytics events from Supabase.');
  }
  return Array.isArray(data) ? data : [];
}
