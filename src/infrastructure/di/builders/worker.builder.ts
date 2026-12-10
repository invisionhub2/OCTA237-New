import type { ServiceBundle } from './service.builder.ts';

const registeredBundles = new WeakSet<ServiceBundle>();

export function registerWorkersAndSubscribersOnce(services: ServiceBundle): void {
  if (registeredBundles.has(services)) {
    return;
  }
  registeredBundles.add(services);

  services.extractionService.registerWorker();
  services.mediaService.registerWorker();
  services.masteryService.registerEventListeners();
  services.notificationService.registerWorker();
  services.notificationService.registerEventListeners();
}
