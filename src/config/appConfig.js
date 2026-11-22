export const APP_CONFIG = {
  appName: "DOOM PDF",
  tagline: "All-in-one Client-Side Private PDF & Document Suite",
  enableAds: true,
  isProVersion: false,
  maxFileSizeMB: 25,
  privacyGuarantee: "100% Private: All processing happens in your browser. Files never touch a remote server.",
  conversionApiUrl: import.meta.env.VITE_CONVERSION_API_URL || null,
  links: {
    github: "https://github.com/tharanipathi18/pdf-editor",
    contact: "support@doompdf.local",
  }
};
