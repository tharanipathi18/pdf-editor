import { resolveConfiguredBackendEnv } from '../lib/urlSecurity.js';

const DEFAULT_API_URL = "https://doom-pdf.onrender.com";
const ENV_OBJ = typeof import.meta !== 'undefined' ? import.meta.env : undefined;
const BACKEND_ENV = resolveConfiguredBackendEnv(ENV_OBJ, DEFAULT_API_URL);

export const APP_CONFIG = {
  appName: "DOOM PDF",
  tagline: "Sovereign Private PDF & Document Suite",
  maxFileSizeMB: 50,
  privacyGuarantee: "10 tools run 100% in your browser. 4 precision tools run on our encrypted zero-retention Python backend with instant auto-deletion.",
  apiUrl: BACKEND_ENV.url,
  conversionApiUrl: BACKEND_ENV.url,
  apiUrlError: BACKEND_ENV.error,
  links: {
    github: "https://github.com/tharanipathi18/pdf-editor",
    contact: "support@doompdf.local",
  }
};
