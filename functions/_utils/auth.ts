// =============================================================================
// AUTH UTILITIES — Role Verification & Session Extraction
// Layer 2 programmatic gating: verifies org membership and role at runtime.
// =============================================================================

import { getOrgMemberRole } from './graphql-client';
import type { OrgRole, HasuraSessionVars } from './types';

/**
 * Extract the user ID from Hasura session variables.
 * Hasura sends session vars with lowercase keys in the action payload.
 *
 * @throws Error if user ID is missing (should never happen for authenticated requests)
 */
export function extractUserId(sessionVars: HasuraSessionVars | Record<string, string>): string {
  // Hasura normalizes header names to lowercase in session_variables
  const userId =
    sessionVars['x-hasura-user-id'] ||
    sessionVars['X-Hasura-User-Id'] ||
    sessionVars['x-hasura-user-Id'];

  if (!userId) {
    throw new Error('Missing x-hasura-user-id in session variables. User is not authenticated.');
  }

  return userId;
}

/**
 * Verify that a user holds one of the required roles in a specific organization.
 *
 * This is Layer 2 (programmatic) enforcement — it runs INSIDE the action handler,
 * independent of Hasura's RLS permission checks (Layer 1).
 *
 * @param userId   - The authenticated user's ID (from JWT / session)
 * @param orgId    - The organization to check membership in
 * @param requiredRoles - Array of roles that satisfy the check (e.g., ['owner', 'editor'])
 *
 * @returns The user's actual role if authorized
 * @throws Error with descriptive message if unauthorized
 */
export async function verifyOrgRole(
  userId: string,
  orgId: string,
  requiredRoles: OrgRole[]
): Promise<OrgRole> {
  const membership = await getOrgMemberRole(orgId, userId);

  if (!membership) {
    throw new AuthorizationError(
      `User ${userId} is not a member of organization ${orgId}.`
    );
  }

  if (!requiredRoles.includes(membership.role)) {
    throw new AuthorizationError(
      `User ${userId} has role '${membership.role}' in org ${orgId}, ` +
      `but this operation requires one of: [${requiredRoles.join(', ')}].`
    );
  }

  return membership.role;
}

/**
 * Custom error class for authorization failures.
 * Handlers catch this to return a 403 instead of a generic 500.
 */
export class AuthorizationError extends Error {
  public readonly statusCode = 403;

  constructor(message: string) {
    super(message);
    this.name = 'AuthorizationError';
  }
}

/**
 * Custom error class for validation failures.
 * Handlers catch this to return a 400.
 */
export class ValidationError extends Error {
  public readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/**
 * Custom error class for resource-not-found failures.
 * Handlers catch this to return a 404.
 */
export class NotFoundError extends Error {
  public readonly statusCode = 404;

  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

/**
 * Map a caught error to an appropriate HTTP status code.
 */
export function getErrorStatusCode(error: unknown): number {
  if (error instanceof AuthorizationError) return 403;
  if (error instanceof ValidationError) return 400;
  if (error instanceof NotFoundError) return 404;
  return 500;
}
