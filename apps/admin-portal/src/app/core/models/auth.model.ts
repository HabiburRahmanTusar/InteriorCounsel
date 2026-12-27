export type UserRole = 'admin' | 'hr' | 'manager' | 'employee' | 'shareholder';

export interface AuthUser {
  id: string;
  employeeId: string;
  username?: string;
  name: string;
  email: string;
  role: UserRole;
  signatureUrl?: string;
  twoFactorEnabled?: boolean;
}

export interface AuthTokens {
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  id?: string;
  employeeId?: string;
  username?: string;
  name?: string;
  email?: string;
  role?: UserRole;
  twoFactorEnabled?: boolean;
  requiresTwoFactor?: boolean;
  tempToken?: string;
}

export interface TwoFactorSetupResponse {
  secret: string;
  otpauthUrl: string;
  issuer: string;
  accountName: string;
}

export interface TwoFactorEnableResponse {
  twoFactorEnabled: boolean;
  backupCodes: string[];
}

export interface LoginPayload {
  email: string;
  password: string;
  rememberMe?: boolean;
}
