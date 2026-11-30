import React, {Suspense} from 'react';
import {BrowserRouter, Navigate, Route, Routes} from 'react-router-dom';
import {useSWUpdate} from './core/pwa/useSWUpdate';
import {AppShell} from './shell/AppShell';
import {ErrorBoundary} from './shell/ErrorBoundary';
import {HomeView} from './shell/HomeView';
import {WorkspaceView} from './shell/WorkspaceView';

const FileManagerView = React.lazy(() =>
  import('./shell/FileManagerView').then((m) => ({default: m.FileManagerView})),
);
const SettingsView = React.lazy(() =>
  import('./shell/SettingsView').then((m) => ({default: m.SettingsView})),
);
const ImplementationReportView = React.lazy(() =>
  import('./shell/ImplementationReportView').then((m) => ({default: m.ImplementationReportView})),
);
const PrivacyPolicyView = React.lazy(() =>
  import('./shell/LegalViews').then((m) => ({default: m.PrivacyPolicyView})),
);
const TermsView = React.lazy(() =>
  import('./shell/LegalViews').then((m) => ({default: m.TermsView})),
);
const LicensesView = React.lazy(() =>
  import('./shell/LegalViews').then((m) => ({default: m.LicensesView})),
);

const RouteFallback: React.FC = () => (
  <div className="space-y-4 p-6">
    <div className="h-9 w-48 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-800" />
    <div className="h-64 animate-pulse rounded-2xl bg-slate-100 dark:bg-slate-900" />
  </div>
);

export default function App() {
  const {offlineReady} = useSWUpdate();

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppShell offlineReady={offlineReady}>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<HomeView offlineReady={offlineReady} />} />
              <Route path="/files" element={<FileManagerView />} />
              <Route path="/workspace" element={<WorkspaceView />} />
              <Route path="/settings" element={<SettingsView />} />
              <Route path="/implementation-report" element={<ImplementationReportView />} />
              <Route path="/privacy-policy" element={<PrivacyPolicyView />} />
              <Route path="/terms" element={<TermsView />} />
              <Route path="/licenses" element={<LicensesView />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </AppShell>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
