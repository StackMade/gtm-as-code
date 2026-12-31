import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { GoogleAuth } from 'google-auth-library';
import { describeAuthFailure, principalOf } from './index.js';

test('missing ADC maps to actionable local/CI guidance', () => {
  const message = describeAuthFailure(new Error('Could not load the default credentials.'));
  assert.match(message, /gcloud auth application-default login/);
  assert.match(message, /GOOGLE_APPLICATION_CREDENTIALS/);
});

test('invalid_grant maps to a re-login hint', () => {
  const message = describeAuthFailure(new Error("invalid_grant: Account has been deleted"));
  assert.match(message, /expired or revoked/);
});

test('unrecognized failure still returns the underlying message, not the raw error object', () => {
  const message = describeAuthFailure(new Error('unexpected 503 from token endpoint'));
  assert.equal(message, 'Google authentication failed: unexpected 503 from token endpoint');
});

// None of these credentials fetch a token: `getCredentials()` only reads the credential itself.
test('principalOf reads client_email from a service-account key', async () => {
  const auth = new GoogleAuth({
    credentials: { type: 'service_account', client_email: 'Deployer@Project.iam.gserviceaccount.com', private_key: 'not-a-key' },
  });
  assert.equal(await principalOf(auth), 'deployer@project.iam.gserviceaccount.com');
});

test('principalOf reads the impersonated service account of a Workload Identity Federation credential', async () => {
  const auth = new GoogleAuth({
    credentials: {
      type: 'external_account',
      audience: '//iam.googleapis.com/projects/1/locations/global/workloadIdentityPools/p/providers/github',
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      token_url: 'https://sts.googleapis.com/v1/token',
      credential_source: { file: '/nonexistent/token' },
      service_account_impersonation_url:
        'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/ci@project.iam.gserviceaccount.com:generateAccessToken',
    },
  });
  assert.equal(await principalOf(auth), 'ci@project.iam.gserviceaccount.com');
});

test('principalOf returns null for user ADC, which names no email', async () => {
  const auth = new GoogleAuth({
    credentials: { type: 'authorized_user', client_id: 'id', client_secret: 'secret', refresh_token: 'token' },
  });
  assert.equal(await principalOf(auth), null);
});

test('principalOf reads the target of gcloud --impersonate-service-account credentials', async () => {
  const auth = new GoogleAuth({
    credentials: {
      type: 'impersonated_service_account',
      source_credentials: { type: 'authorized_user', client_id: 'id', client_secret: 'secret', refresh_token: 'token' },
      service_account_impersonation_url:
        'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/Deployer@project.iam.gserviceaccount.com:generateAccessToken',
      delegates: [],
    } as never,
  });
  assert.equal(await principalOf(auth), 'deployer@project.iam.gserviceaccount.com');
});

// A child process, because this file imports the SDK itself.
test('the CLI starts without loading google-auth-library', () => {
  const script = `
    process.execArgv = []; // commander reads argv differently under --eval
    process.argv = ['node', 'gtm-code', 'validate', '-c', '/nonexistent.yaml'];
    console.error = () => {};
    await import(${JSON.stringify(new URL('../../../cli/index.js', import.meta.url).href)});
    const { createRequire } = await import('node:module');
    process.exitCode = 0;
    console.log(Object.keys(createRequire(import.meta.url).cache).filter((file) => file.includes('google-auth-library')).length);
  `;
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }).trim(), '0');
});
