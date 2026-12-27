import { Injectable, signal, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { tap, shareReplay, finalize } from 'rxjs/operators';

import { environment } from '../../../environments/environment';
import {
  AuthTokens,
  LoginPayload,
  AuthUser,
  TwoFactorSetupResponse,
  TwoFactorEnableResponse,
} from '../models/auth.model';

/**
 * Auth service — handles tokens, current user, and session state.
 * Business logic NOT implemented yet — see build plan §8 (Setup & Auth).
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiBaseUrl}/auth`;

  private readonly _accessToken = signal<string | null>(null);
  private readonly _user = signal<AuthUser | null>(null);
  private refreshInProgress$: Observable<AuthTokens> | null = null;

  readonly accessToken = this._accessToken.asReadonly();
  readonly currentUser = this._user.asReadonly();

  isAuthenticated = computed(() => this._accessToken() !== null);
  currentRole = computed(() => this._user()?.role ?? null);

  login(payload: LoginPayload): Observable<AuthTokens> {
    return this.http.post<AuthTokens>(`${this.baseUrl}/login`, payload).pipe(
      tap((tokens: any) => {
        if (tokens?.requiresTwoFactor) {
          return;
        }
        const user: AuthUser = {
          id: tokens.id || '',
          employeeId: tokens.employeeId || '',
          username: tokens.username || '',
          name: tokens.name || payload.email.split('@')[0],
          email: tokens.email || payload.email,
          role: tokens.role || 'admin',
          twoFactorEnabled: Boolean(tokens.twoFactorEnabled),
        };
        this.setSession(tokens, user, payload.rememberMe ?? false);
      }),
    );
  }

  verifyTwoFactorLogin(payload: {
    tempToken: string;
    code: string;
    rememberMe?: boolean;
  }): Observable<AuthTokens> {
    return this.http
      .post<AuthTokens>(`${this.baseUrl}/2fa/verify-login`, {
        tempToken: payload.tempToken,
        code: payload.code,
      })
      .pipe(
        tap((tokens: any) => {
          const user: AuthUser = {
            id: tokens.id || '',
            employeeId: tokens.employeeId || '',
            username: tokens.username || '',
            name: tokens.name || '',
            email: tokens.email || '',
            role: tokens.role || 'employee',
            twoFactorEnabled: Boolean(tokens.twoFactorEnabled),
          };
          this.setSession(tokens, user, payload.rememberMe ?? false);
        }),
      );
  }

  setupTwoFactor(): Observable<TwoFactorSetupResponse> {
    return this.http.post<TwoFactorSetupResponse>(`${this.baseUrl}/2fa/setup`, {});
  }

  enableTwoFactor(code: string): Observable<TwoFactorEnableResponse> {
    return this.http.post<TwoFactorEnableResponse>(`${this.baseUrl}/2fa/enable`, { code });
  }

  disableTwoFactor(payload: {
    password: string;
    code: string;
  }): Observable<{ twoFactorEnabled: boolean }> {
    return this.http.post<{ twoFactorEnabled: boolean }>(`${this.baseUrl}/2fa/disable`, payload);
  }

  logout(): Observable<void> {
    const refreshToken =
      localStorage.getItem('refreshToken') || sessionStorage.getItem('refreshToken');
    return this.http
      .post<void>(`${this.baseUrl}/logout`, { refreshToken })
      .pipe(finalize(() => this.clearSession()));
  }

  refreshToken(refreshToken: string): Observable<AuthTokens> {
    return this.http.post<AuthTokens>(`${this.baseUrl}/refresh-token`, { refreshToken });
  }

  refreshSession(): Observable<AuthTokens> {
    if (this.refreshInProgress$) {
      return this.refreshInProgress$;
    }

    const refreshToken =
      localStorage.getItem('refreshToken') || sessionStorage.getItem('refreshToken');
    if (!refreshToken) {
      return throwError(() => new Error('No refresh token available'));
    }

    this.refreshInProgress$ = this.http
      .post<AuthTokens>(`${this.baseUrl}/refresh-token`, { refreshToken })
      .pipe(
        tap((tokens: any) => {
          const user: AuthUser = {
            id: tokens.id || '',
            employeeId: tokens.employeeId || '',
            name: tokens.name || this.currentUser()?.name || '',
            email: tokens.email || this.currentUser()?.email || '',
            role: tokens.role || this.currentUser()?.role || 'admin',
          };
          const rememberMe = localStorage.getItem('refreshToken') !== null;
          this.setSession(tokens, user, rememberMe);
        }),
        shareReplay(1),
        finalize(() => {
          this.refreshInProgress$ = null;
        }),
      );

    return this.refreshInProgress$;
  }

  forgotPassword(email: string): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/forgot-password`, { email });
  }

  resetPassword(payload: { resetToken: string; newPassword: string }): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/reset-password`, payload);
  }

  changePassword(payload: { oldPassword: string; newPassword: string }): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/change-password`, payload);
  }

  getMe(): Observable<AuthUser> {
    return this.http.get<AuthUser>(`${this.baseUrl}/me`);
  }

  updateMySignature(signatureUrl: string): Observable<AuthUser> {
    return this.http.put<AuthUser>(`${this.baseUrl}/me/signature`, { signatureUrl });
  }

  updateMyProfile(payload: Record<string, any>): Observable<any> {
    return this.http.put<any>(`${this.baseUrl}/me/profile`, payload);
  }

  getMyWallet(): Observable<any> {
    return this.http.get<any>(`${this.baseUrl}/me/wallet`);
  }

  // ---- Session helpers ----

  setSession(tokens: AuthTokens, user: AuthUser, rememberMe: boolean = false): void {
    const accessToken = tokens.accessToken || '';
    const refreshToken = tokens.refreshToken || '';
    this._accessToken.set(accessToken);
    this._user.set(user);
    const storage = rememberMe ? localStorage : sessionStorage;
    storage.setItem('accessToken', accessToken);
    storage.setItem('refreshToken', refreshToken);
    storage.setItem('currentUser', JSON.stringify(user));

    const otherStorage = rememberMe ? sessionStorage : localStorage;
    otherStorage.removeItem('accessToken');
    otherStorage.removeItem('refreshToken');
    otherStorage.removeItem('currentUser');
  }

  clearSession(): void {
    this._accessToken.set(null);
    this._user.set(null);
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('currentUser');
    sessionStorage.removeItem('accessToken');
    sessionStorage.removeItem('refreshToken');
    sessionStorage.removeItem('currentUser');
  }

  restoreSession(): void {
    const token = localStorage.getItem('accessToken') || sessionStorage.getItem('accessToken');
    const userStr = localStorage.getItem('currentUser') || sessionStorage.getItem('currentUser');
    if (token) {
      this._accessToken.set(token);
    }
    if (userStr) {
      try {
        this._user.set(JSON.parse(userStr));
      } catch (e) {
        console.error('Failed to restore user from storage', e);
      }
    }
  }
}
