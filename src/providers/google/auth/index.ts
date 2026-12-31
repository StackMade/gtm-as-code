import type { AuthClient, GoogleAuth, GoogleAuthOptions } from 'google-auth-library';

/**
 * `GoogleAuth` already implements Google's credential discovery chain (ADC,
 * service-account key, Workload Identity Federation), so this file only adds
 * scoping and safe error reporting.
 *
 * Never log the return value of `authorize()` or anything read off it: it is
 * (or carries) the live credential.
 */

export const SCOPES = {
  gtmReadonly: 'https://www.googleapis.com/auth/tagmanager.readonly',
  gtmEdit: 'https://www.googleapis.com/auth/tagmanager.edit.containers',
  /** `workspaces/{id}:create_version` needs this on top of `gtmPublish` — `tagmanager.publish` alone 403s. */
  gtmEditVersions: 'https://www.googleapis.com/auth/tagmanager.edit.containerversions',
  gtmPublish: 'https://www.googleapis.com/auth/tagmanager.publish',
  ga4Edit: 'https://www.googleapis.com/auth/analytics.edit',
  ga4Readonly: 'https://www.googleapis.com/auth/analytics.readonly',
  /** GTM has no read-only scope for user permissions, so `plan` and `drift` need this one too when `access:` is declared. */
  gtmManageUsers: 'https://www.googleapis.com/auth/tagmanager.manage.users',
  ga4ManageUsers: 'https://www.googleapis.com/auth/analytics.manage.users',
  ga4ManageUsersReadonly: 'https://www.googleapis.com/auth/analytics.manage.users.readonly',
} as const;

export class GoogleAuthError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'GoogleAuthError';
  }
}

/** Imported on first use: every command loads this file for its scopes and errors, and `validate` or `--version` never authorize. */
async function googleAuth(options?: GoogleAuthOptions): Promise<GoogleAuth> {
  const { GoogleAuth } = await import('google-auth-library');
  return new GoogleAuth(options);
}

/** Throws GoogleAuthError, never the raw SDK error — that one can stringify request detail. */
export async function authorize(scopes: string[]): Promise<AuthClient> {
  const auth = await googleAuth({ scopes });
  try {
    return await auth.getClient();
  } catch (error) {
    throw new GoogleAuthError(describeAuthFailure(error), { cause: error });
  }
}

/**
 * Like `authorize`, plus the email of the identity the requests run as, or `null` when the
 * credential does not name one: user ADC from `gcloud auth application-default login`, and
 * Workload Identity Federation without service-account impersonation. `getCredentials()` reads
 * `client_email` off a service-account key, the target of impersonated credentials, the email in
 * an external account's `service_account_impersonation_url`, or the GCE metadata server. Its result
 * also carries the private key of a key file, so only `client_email` is read from it.
 */
export async function authorizeWithPrincipal(scopes: string[]): Promise<{ client: AuthClient; principal: string | null }> {
  const auth = await googleAuth({ scopes });
  let client: AuthClient;
  try {
    client = await auth.getClient();
  } catch (error) {
    throw new GoogleAuthError(describeAuthFailure(error), { cause: error });
  }
  return { client, principal: await principalOf(auth) };
}

export async function principalOf(auth: GoogleAuth): Promise<string | null> {
  try {
    const email = (await auth.getCredentials()).client_email;
    return email ? email.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Project id inferred from the active credential — safe to log. */
export async function currentProjectId(): Promise<string | null> {
  const auth = await googleAuth();
  try {
    return await auth.getProjectId();
  } catch {
    return null;
  }
}

export function describeAuthFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/could not load the default credentials/i.test(message)) {
    return [
      'No Google credentials found.',
      'Local development: run `gcloud auth application-default login`.',
      'CI/CD: set GOOGLE_APPLICATION_CREDENTIALS to a service-account key file, or configure Workload Identity Federation.',
    ].join('\n');
  }
  if (/invalid_grant/i.test(message)) {
    return [
      'Google credentials were rejected (invalid_grant) — they may be expired or revoked.',
      'Local development: run `gcloud auth application-default login` again.',
    ].join('\n');
  }
  return `Google authentication failed: ${message}`;
}
