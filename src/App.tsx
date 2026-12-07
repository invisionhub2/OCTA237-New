/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { getClientConfig } from './infrastructure/config/env.ts';
import { ConsoleLogger } from './infrastructure/logging/console-logger.ts';
import { ErrorBoundary } from './presentation/components/ErrorBoundary.tsx';
import { FoundationPage } from './presentation/pages/FoundationPage.tsx';

const config = getClientConfig();
const logger = new ConsoleLogger(config.logLevel, { service: 'web', env: config.env });

export default function App() {
  return (
    <ErrorBoundary logger={logger}>
      <FoundationPage appName={config.appName} />
    </ErrorBoundary>
  );
}
