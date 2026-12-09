import { createContext, useContext, type ReactNode } from 'react';
import type { BrowserAppDependencies } from '../../application/ports/browser-workspace.port.ts';

const BrowserServicesContext = createContext<BrowserAppDependencies | null>(null);

export function BrowserServicesProvider({
  dependencies,
  children,
}: {
  readonly dependencies: BrowserAppDependencies;
  readonly children: ReactNode;
}) {
  return (
    <BrowserServicesContext.Provider value={dependencies}>
      {children}
    </BrowserServicesContext.Provider>
  );
}

export function useBrowserServices(): BrowserAppDependencies {
  const ctx = useContext(BrowserServicesContext);
  if (ctx === null) {
    throw new Error('useBrowserServices must be used inside BrowserServicesProvider.');
  }
  return ctx;
}
