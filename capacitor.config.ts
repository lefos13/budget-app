import type { CapacitorConfig } from '@capacitor/cli';

/*
 * The bundled shell: the exported web UI ships inside the APK/AAB and calls the deployed
 * API over HTTPS with a Bearer token. `androidScheme: 'https'` keeps IndexedDB/localStorage
 * on a secure origin; the page never loads the remote web app.
 */
const config: CapacitorConfig = {
  appId: 'gr.lnf.budget',
  appName: 'Aura Budget',
  webDir: 'out',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: false,
      backgroundColor: '#4f46e5',
      showSpinner: false,
    },
    StatusBar: {
      overlaysWebView: true,
    },
  },
};

export default config;
