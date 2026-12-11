import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { UserRole } from '../../generated/prisma/client.js';
import type { AuthContext, AuthenticatedRequest, RequestMeta } from './auth.types.js';

export const IS_PUBLIC_KEY = 'auth:public';
export const ANY_AUTHENTICATED_KEY = 'auth:any';
export const ROLES_KEY = 'auth:roles';
export const PERMISSIONS_KEY = 'auth:permissions';
export const CREDENTIAL_ENDPOINT_KEY = 'auth:credential-endpoint';

/**
 * Every route must declare who may call it, or the access guard refuses it (fail closed):
 *  - `@Public()`                      no login needed
 *  - `@Authenticated()`               any signed-in user, whatever the role (own-data endpoints; services still
 *                                     check ownership)
 *  - `@Roles(UserRole.X, ...)`        signed in with one of these roles
 *  - `@RequirePermissions('a.b', ..)` an admin who holds ALL listed permissions (Super Admin holds every one)
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const Authenticated = () => SetMetadata(ANY_AUTHENTICATED_KEY, true);
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
export const RequirePermissions = (...permissions: string[]) => SetMetadata(PERMISSIONS_KEY, permissions);

/** Marks a login-style endpoint: it also gets the strict per-account attempt limit, not just the per-IP flood limit. */
export const CredentialEndpoint = () => SetMetadata(CREDENTIAL_ENDPOINT_KEY, true);

/** The caller, as resolved by the access guard. Only valid on routes that are not `@Public()`. */
export const CurrentAuth = createParamDecorator((_data: unknown, context: ExecutionContext): AuthContext => {
  const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!request.auth) throw new Error('CurrentAuth used on a route that does not require authentication');
  return request.auth;
});

/** Request id, client IP and user agent, for the audit trail. */
export const Meta = createParamDecorator((_data: unknown, context: ExecutionContext): RequestMeta => {
  const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
  const userAgent = request.header('user-agent');
  return {
    requestId: request.id,
    ip: request.ip,
    userAgent: userAgent ? userAgent.slice(0, 300) : undefined,
  };
});
