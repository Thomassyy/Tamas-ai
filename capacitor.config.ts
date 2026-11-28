import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.tamasai.app",
  appName: "TAMAS AI",
  webDir: "dist",
  server: {
    // The existing Render deployment hosts the UI and its /api endpoints.
    // Keeping the app on this origin avoids exposing the Gemini API key in the APK.
    url: "https://tamas-ai-1.onrender.com",
    cleartext: false
  }
};

export default config;
