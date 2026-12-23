import { Suspense, lazy } from 'react';
import type { FC } from 'react';
import { Theme } from '@radix-ui/themes';
import { OverlayStackProvider } from './components/OverlayStack';
import { SessionProvider } from './state/SessionContext';
import { PreferencesProvider, usePreferences } from './state/PreferencesContext';
import { LedgerProvider } from './state/LedgerContext';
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
  <div className="flex flex-col gap-4">
    <Skeleton className="h-8 w-36" />
    <Skeleton className="h-36 w-full rounded-[var(--ui-radius-card)]" />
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

const ThemedRoot: FC = () => {
  const { resolvedTheme } = usePreferences();

  return (
    <Theme
      appearance={resolvedTheme}
      grayColor="sand"
      accentColor="bronze"
      radius="medium"
      scaling="100%"
      panelBackground="solid"
      data-theme="warm"
    >
      <TooltipReadyProvider>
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
      </TooltipReadyProvider>
    </Theme>
  );
};

export default function App() {
  return (
    <OverlayStackProvider>
      <PreferencesProvider>
        <ThemedRoot />
      </PreferencesProvider>
    </OverlayStackProvider>
  );
}
