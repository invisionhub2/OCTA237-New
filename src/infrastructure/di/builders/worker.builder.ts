import type { ServiceBundle } from './service.builder.ts';

const registeredBundles = new WeakMap<ServiceBundle, () => void>();

export function registerWorkersAndSubscribersOnce(services: ServiceBundle): () => void {
  const existingStopper = registeredBundles.get(services);
  if (existingStopper) {
    return existingStopper;
  }

  services.extractionService.registerWorker();
  services.mediaService.registerWorker();
  services.analyticsService.registerWorker();
  services.analyticsService.registerEventListeners();
  services.masteryService.registerEventListeners();
  services.notificationService.registerOutboxHandler('analytics.recompute_requested', (record) =>
    services.analyticsService.handleOutboxRecompute(record),
  );
  services.notificationService.registerWorker();
  services.notificationService.registerEventListeners();
  const stopOutboxPoller = services.notificationService.startOutboxPoller(5_000);

  const stopAll = () => {
    stopOutboxPoller();
  };
  registeredBundles.set(services, stopAll);
  return stopAll;
}
