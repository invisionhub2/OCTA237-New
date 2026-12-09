/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getClientConfig } from './infrastructure/config/env.ts';
import { ConsoleLogger } from './infrastructure/logging/console-logger.ts';
import { ErrorBoundary } from './presentation/components/ErrorBoundary.tsx';
import { AuthProvider } from './presentation/features/auth/AuthContext.tsx';
import { WorkspaceShell } from './presentation/layout/WorkspaceShell.tsx';

const config = getClientConfig();
const logger = new ConsoleLogger(config.logLevel, { service: 'web', env: config.env });

export default function App() {
  return (
    <ErrorBoundary logger={logger}>
      <AuthProvider>
        <WorkspaceShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
