/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { BrowserAppDependencies } from './application/ports/browser-workspace.port.ts';
import { ErrorBoundary } from './presentation/components/ErrorBoundary.tsx';
import { BrowserServicesProvider } from './presentation/context/BrowserServicesContext.tsx';
import { AuthProvider } from './presentation/features/auth/AuthContext.tsx';
import { WorkspaceShell } from './presentation/layout/WorkspaceShell.tsx';

export interface AppProps {
  readonly dependencies: BrowserAppDependencies;
}

export default function App({ dependencies }: AppProps) {
  return (
    <ErrorBoundary logger={dependencies.logger}>
      <BrowserServicesProvider dependencies={dependencies}>
        <AuthProvider>
          <WorkspaceShell />
        </AuthProvider>
      </BrowserServicesProvider>
    </ErrorBoundary>
  );
}
