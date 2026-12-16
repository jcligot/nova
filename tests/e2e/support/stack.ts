import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync } from 'node:fs';
import { resolve } from 'node:path';

const REPO_ROOT = resolve(process.cwd(), '..', '..');
const DOCKER_DIR = resolve(REPO_ROOT, 'docker');

export type Provider = 'keycloak';

export interface StackOptions {
  provider: Provider;
  /** Maximum number of seconds to wait for both readiness probes. */
  bootTimeoutSeconds?: number;
}

function copyTemplate(src: string, dst: string): void {
  copyFileSync(src, dst);
  console.log(`[e2e] copied ${src} → ${dst}`);
}

/**
 * Stages the right environment file + frontend runtime config, then
 * brings up the docker compose stack for the requested provider.
 */
export function startStack({ provider, bootTimeoutSeconds = 240 }: StackOptions): void {
  copyTemplate(
    resolve(REPO_ROOT, 'deploy', `env.${provider}.example`),
    resolve(DOCKER_DIR, '.env'),
  );
  copyTemplate(
    resolve(REPO_ROOT, 'deploy', `config.${provider}.js`),
    resolve(REPO_ROOT, 'frontend', 'public', 'config.js'),
  );

  // Detached `up -d --build` so the test runner does not own the
  // docker-compose foreground.
  const result = spawnSync(
    'docker',
    ['compose', '--profile', provider, 'up', '-d', '--build'],
    { cwd: DOCKER_DIR, stdio: 'inherit' },
  );
  if (result.status !== 0) {
    throw new Error(`docker compose --profile ${provider} up failed (exit ${result.status})`);
  }

  // Stream logs in the background to make CI failures debuggable.
  const tail = spawn(
    'docker',
    ['compose', '--profile', provider, 'logs', '--follow', '--tail', '0'],
    { cwd: DOCKER_DIR, stdio: ['ignore', 'inherit', 'inherit'] },
  );
  tail.unref();

  return waitForReadiness(bootTimeoutSeconds);
}

/**
 * Polls the health endpoints of both the Annumica backend and the IdP
 * (via OIDC discovery). Returns when both respond, throws on timeout.
 */
async function waitForReadiness(timeoutSeconds: number): Promise<void> {
  const deadline = Date.now() + timeoutSeconds * 1000;
  const apiHealth = process.env.E2E_BACKEND_URL
    ? `${process.env.E2E_BACKEND_URL.replace(/\/$/, '')}/api/health`
    : 'http://localhost:4001/api/health';
  const issuer = (process.env.OIDC_ISSUER_URL ?? '').replace(/\/$/, '');
  const discovery = issuer ? `${issuer}/.well-known/openid-configuration` : null;

  const probes = [apiHealth, discovery].filter(Boolean) as string[];

  console.log(`[e2e] waiting for readiness on:`, probes);

  while (Date.now() < deadline) {
    let ready = true;
    for (const url of probes) {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          ready = false;
          break;
        }
      } catch {
        ready = false;
        break;
      }
    }
    if (ready) {
      console.log('[e2e] stack ready');
      return;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Stack not ready within ${timeoutSeconds}s (probes: ${probes.join(', ')})`);
}

/** Brings the docker stack down. */
export function stopStack(): void {
  spawnSync(
    'docker',
    ['compose', '--profile', 'keycloak', 'down', '--volumes', '--remove-orphans'],
    { cwd: DOCKER_DIR, stdio: 'inherit' },
  );
}

/** Resolves the issuer URL for the requested provider. */
export function expectedIssuer(_provider: Provider): string {
  return 'http://localhost:8080/realms/annumica';
}
