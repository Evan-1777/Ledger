import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.evan1777.ledger',
  appName: 'Ledger',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    CapacitorHttp: {
      enabled: true,
    },
    Keyboard: {
      resize: 'body' as unknown as import('@capacitor/keyboard').KeyboardResize,
      resizeOnFullScreen: false,
    },
    StatusBar: {
      overlaysWebView: false,
    },
  },
};

export default config;
