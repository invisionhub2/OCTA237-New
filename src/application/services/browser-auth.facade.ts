import type { BrowserAuthGateway, BrowserAuthUseCases } from '../ports/browser-workspace.port.ts';
import type { SessionAuthResult } from '../services/auth.service.ts';

/**
 * Browser-side authentication application facade.
 * Orchestrates sign-in, registration, bootstrap admin claim, logout, and in-memory bearer token
 * state via BrowserAuthGateway without coupling presentation components to HTTP transport modules.
 */
export class BrowserAuthFacade implements BrowserAuthUseCases {
  private readonly gateway: BrowserAuthGateway;

  constructor(gateway: BrowserAuthGateway) {
    this.gateway = gateway;
  }

  public async getBootstrapStatus(): Promise<{ readonly needsAdminBootstrap: boolean }> {
    return await this.gateway.getBootstrapStatus();
  }

  public async login(email: string, password: string): Promise<SessionAuthResult> {
    const result = await this.gateway.login({ email, password });
    this.gateway.setBearerToken(result.token);
    return result;
  }

  public async register(
    fullName: string,
    email: string,
    password: string,
  ): Promise<SessionAuthResult> {
    const result = await this.gateway.register({ fullName, email, password });
    this.gateway.setBearerToken(result.token);
    return result;
  }

  public async bootstrapAdmin(
    fullName: string,
    email: string,
    password: string,
  ): Promise<SessionAuthResult> {
    const result = await this.gateway.bootstrapAdmin({ fullName, email, password });
    this.gateway.setBearerToken(result.token);
    return result;
  }

  public async logout(): Promise<void> {
    try {
      await this.gateway.logout();
    } finally {
      this.gateway.setBearerToken(null);
    }
  }
}
