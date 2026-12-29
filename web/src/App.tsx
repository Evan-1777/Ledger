import { Suspense, lazy } from 'react';
import type { FC } from 'react';
import { TooltipProvider } from './ui';
import { OverlayStackProvider } from './components/OverlayStack';
import { SessionProvider } from './state/SessionContext';
import { PreferencesProvider } from './state/PreferencesContext';
import { LedgerProvider, useLedger } from './state/LedgerContext';
import { MobileClientProvider } from './state/MobileClientContext';
import { AuthGate } from './components/AuthGate';
import { AppShell } from './components/AppShell';
import type { NavTab } from './components/AppShell';
import { RecordSheet } from './components/RecordSheet';
import { Skeleton, TooltipReadyProvider } from './components/primitives';
import { StreamPage } from './pages/StreamPage';

const StatsPage = lazy(() =>
  import('./pages/StatsPage').then((m) => ({ default: m.StatsPage }))
);
const SubscriptionsPage = lazy(() =>
  import('./pages/SubscriptionsPage').then((m) => ({ default: m.SubscriptionsPage }))
);
const AssetsPage = lazy(() =>
  import('./pages/AssetsPage').then((m) => ({ default: m.AssetsPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

const PageFallback: FC = () => (
  <div className="flex flex-col gap-4 p-5">
    <Skeleton className="h-7 w-28" />
    <Skeleton className="h-28 w-full rounded-[var(--ui-radius-card)]" />
    <Skeleton className="h-52 w-full rounded-[var(--ui-radius-card)]" />
  </div>
);

function renderTabPage(tab: NavTab) {
  switch (tab) {
    case 'stream':
      return <StreamPage />;
    case 'stats':
      return (
        <Suspense fallback={<PageFallback />}>
          <StatsPage />
        </Suspense>
      );
    case 'subscriptions':
      return (
        <Suspense fallback={<PageFallback />}>
          <SubscriptionsPage />
        </Suspense>
      );
    case 'assets':
      return (
        <Suspense fallback={<PageFallback />}>
          <AssetsPage />
        </Suspense>
      );
    case 'settings':
      return (
        <Suspense fallback={<PageFallback />}>
          <SettingsPage />
        </Suspense>
      );
  }
}

const ConnectedAppShell: FC = () => {
  const {
    refreshConfig,
    refreshTransactions,
    refreshStatsSummary,
    refreshRangeStats,
    refreshSubscriptions,
    refreshTemplates,
    refreshExchangeRate,
  } = useLedger();

  const handleRemoteRevisionChanged = () => {
    void Promise.all([
      refreshConfig(),
      refreshTransactions(),
      refreshStatsSummary(),
      refreshRangeStats(),
      refreshSubscriptions(),
      refreshTemplates(),
      refreshExchangeRate(),
    ]);
  };

  return (
    <MobileClientProvider onRemoteRevisionChanged={handleRemoteRevisionChanged}>
      <AppShell
        renderPage={renderTabPage}
        renderRecordHost={() => <RecordSheet />}
      />
    </MobileClientProvider>
  );
};

export default function App() {
  return (
    <OverlayStackProvider>
      <PreferencesProvider>
        <TooltipProvider delayDuration={350}>
          <TooltipReadyProvider>
            <SessionProvider>
              <AuthGate>
                <LedgerProvider>
                  <ConnectedAppShell />
                </LedgerProvider>
              </AuthGate>
            </SessionProvider>
          </TooltipReadyProvider>
        </TooltipProvider>
      </PreferencesProvider>
    </OverlayStackProvider>
  );
}
