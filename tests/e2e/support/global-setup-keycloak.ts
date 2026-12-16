import { startStack } from './stack';

export default async function globalSetup(): Promise<void> {
  // Make the issuer URL visible to readiness checks.
  process.env.OIDC_ISSUER_URL = 'http://localhost:8080/realms/annumica';
  startStack({ provider: 'keycloak' });
}
