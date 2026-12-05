import { OverlayStackProvider } from './components/OverlayStack';
import { SessionProvider } from './state/SessionContext';
import { PreferencesProvider } from './state/PreferencesContext';
import { LedgerProvider } from './state/LedgerContext';
import { AuthGate } from './components/AuthGate';
import { AppShell } from './components/AppShell';
import type { NavTab } from './components/AppShell';
import { RecordSheet } from './components/RecordSheet';
import { StreamPage } from './pages/StreamPage';
import { StatsPage } from './pages/StatsPage';
import { SubscriptionsPage } from './pages/SubscriptionsPage';
import { AssetsPage } from './pages/AssetsPage';
import { SettingsPage } from './pages/SettingsPage';

function renderTabPage(tab: NavTab) {
  switch (tab) {
    case 'stream':
      return <StreamPage />;
    case 'stats':
      return <StatsPage />;
    case 'subscriptions':
      return <SubscriptionsPage />;
    case 'assets':
      return <AssetsPage />;
    case 'settings':
      return <SettingsPage />;
  }
}

export default function App() {
  return (
    <OverlayStackProvider>
      <PreferencesProvider>
        <SessionProvider>
          <AuthGate>
            <LedgerProvider>
              <AppShell
                renderPage={renderTabPage}
                renderRecordHost={() => <RecordSheet />}
              />
            </LedgerProvider>
          </AuthGate>
        </SessionProvider>
      </PreferencesProvider>
    </OverlayStackProvider>
  );
}
