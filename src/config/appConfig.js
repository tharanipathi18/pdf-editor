export const APP_CONFIG = {
  appName: "DOOM PDF",
  tagline: "Sovereign Private PDF & Document Suite",
  enableAds: true,
  isProVersion: false,
  maxFileSizeMB: 50,
  privacyGuarantee: "10 tools run 100% in your browser. 3 precision tools run on our encrypted zero-retention Python backend with instant auto-deletion.",
  apiUrl: import.meta.env.VITE_API_URL || import.meta.env.VITE_CONVERSION_API_URL || "http://localhost:7860",
  conversionApiUrl: import.meta.env.VITE_API_URL || import.meta.env.VITE_CONVERSION_API_URL || "http://localhost:7860",
  links: {
    github: "https://github.com/tharanipathi18/pdf-editor",
    contact: "support@doompdf.local",
  }
};
