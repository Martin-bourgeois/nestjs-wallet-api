import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TEST_API_KEYS } from './test-app';

describe('Limitation de débit par clé API (e2e)', () => {
  const LIMIT = 5;
  const previous = process.env.RATE_LIMIT_PER_MINUTE;
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;

  // Route protégée et peu coûteuse : chaque appel compte, même quand la ressource n'existe pas
  const probe = (key: string) =>
    request(server).get('/wallets/00000000-0000-4000-8000-000000000000').set('X-Api-Key', key);

  beforeAll(async () => {
    process.env.RATE_LIMIT_PER_MINUTE = String(LIMIT);
    ({ app } = await createTestApp());
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app.close();
    if (previous === undefined) delete process.env.RATE_LIMIT_PER_MINUTE;
    else process.env.RATE_LIMIT_PER_MINUTE = previous;
  });

  it('refuse la requête au-delà de la limite, avec Retry-After', async () => {
    for (let i = 0; i < LIMIT; i++) {
      expect((await probe(TEST_API_KEYS.agent)).status).toBe(404);
    }
    const refused = await probe(TEST_API_KEYS.agent).expect(429);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('chaque clé a son propre budget', async () => {
    expect((await probe(TEST_API_KEYS.treasurer)).status).toBe(404);
  });

  it('une clé inconnue reçoit 401, jamais 429, et ne consomme aucun budget', async () => {
    for (let i = 0; i < LIMIT * 3; i++) {
      await probe('cle-inventee').expect(401);
    }
  });

  it('la santé reste accessible même quand la limite est atteinte', async () => {
    await request(server).get('/health').expect((res) => expect(res.status).toBeLessThan(500));
  });
});
