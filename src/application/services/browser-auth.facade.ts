import type { PublicUser } from '../ports/auth.repository.port.ts';
import {
  ClientGatewayError,
  type BrowserAuthGateway,
  type BrowserAuthUseCases,
} from '../ports/browser-workspace.port.ts';
import type { Permission } from '../../domain/auth/rbac.ts';
import type { SessionAuthResult } from '../services/auth.service.ts';

/**
 * Browser-side authentication application facade.
 * Orchestrates cookie-backed session restoration, sign-in, registration, verification,
 * password recovery, and optional in-memory bearer state via BrowserAuthGateway.
 */
export class BrowserAuthFacade implements BrowserAuthUseCases {
  private readonly gateway: BrowserAuthGateway;

  constructor(gateway: BrowserAuthGateway) {
    this.gateway = gateway;
  }

  public async getBootstrapStatus(): Promise<{ readonly needsAdminBootstrap: boolean }> {
    return await this.gateway.getBootstrapStatus();
  }

  public async restoreSession(): Promise<{
    readonly user: PublicUser;
    readonly permissions: readonly Permission[];
  } | null> {
    try {
      return await this.gateway.getMe();
    } catch (error) {
      if (error instanceof ClientGatewayError && error.statusCode === 401) {
        return null;
      }
      throw error;
    }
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

  public async requestEmailVerification() {
    return await this.gateway.requestEmailVerification();
  }

  public async confirmEmailVerification(token: string) {
    return await this.gateway.confirmEmailVerification(token);
  }

  public async requestPasswordReset(email: string) {
    return await this.gateway.requestPasswordReset(email);
  }

  public async confirmPasswordReset(token: string, newPassword: string) {
    const res = await this.gateway.confirmPasswordReset(token, newPassword);
    this.gateway.setBearerToken(null);
    return res;
  }

  public async logout(): Promise<void> {
    try {
      await this.gateway.logout();
    } finally {
      this.gateway.setBearerToken(null);
    }
  }
}
