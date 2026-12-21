import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TEST_API_KEYS } from './test-app';

/**
 * Concurrence réelle : ces scénarios lancent de nombreuses requêtes simultanées contre
 * une vraie base PostgreSQL. pg-mem ne gère pas les verrous de lignes, donc ces tests
 * ne peuvent pas tourner en mémoire.
 *
 * Lancement : PG_TEST_URL=postgres://user:pass@localhost:5432/base npm run test:e2e -- concurrency
 * La base est entièrement recréée à chaque exécution : ne pas la pointer vers une base utile.
 */
const PG_TEST_URL = process.env.PG_TEST_URL;

/** Les attentes de verrous s'ajoutent : le délai par défaut de Jest (5 s) ne suffit pas */
jest.setTimeout(60_000);
const describeWithPostgres = PG_TEST_URL ? describe : describe.skip;

describeWithPostgres('Concurrence sur PostgreSQL', () => {
  let app: INestApplication;
  let server: ReturnType<INestApplication['getHttpServer']>;
  const key = TEST_API_KEYS.treasurer;

  beforeAll(async () => {
    ({ app } = await createTestApp({ databaseUrl: PG_TEST_URL }));
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app.close();
  });

  const post = (url: string) => request(server).post(url).set('X-Api-Key', key);
  const get = (url: string) => request(server).get(url).set('X-Api-Key', key);

  const createWallet = async (phone: string, dailyLimit?: number) => {
    const wallet = (
      await post('/wallets').send({ ownerName: `Titulaire ${phone}`, phone }).expect(201)
    ).body;
    await post(`/wallets/${wallet.id}/verification`)
      .send({ ownerName: `Titulaire ${phone}` })
      .expect(201);
    if (dailyLimit !== undefined) {
      await request(server)
        .put(`/wallets/${wallet.id}/daily-limit`)
        .set('X-Api-Key', key)
        .send({ limit: dailyLimit })
        .expect(200);
    }
    return wallet.id as string;
  };

  const deposit = (walletId: string, amount: number) =>
    post(`/wallets/${walletId}/deposits`).send({ amount }).expect(201);

  const balanceOf = async (walletId: string): Promise<number> =>
    (await get(`/wallets/${walletId}`).expect(200)).body.balance;

  /** Lance toutes les requêtes en même temps et renvoie les codes HTTP obtenus */
  const fire = async (requests: Array<() => request.Test>): Promise<number[]> => {
    const responses = await Promise.all(requests.map((send) => send()));
    return responses.map((r) => r.status);
  };

  it('retraits simultanés : jamais plus que le solde, jamais de solde négatif', async () => {
    const wallet = await createWallet('+2290100000001');
    await deposit(wallet, 20_000);

    const statuses = await fire(
      Array.from({ length: 50 }, () => () =>
        post(`/wallets/${wallet}/withdrawals`).send({ amount: 1_000 }),
      ),
    );

    expect(statuses.filter((s) => s === 201)).toHaveLength(20);
    expect(statuses.filter((s) => s === 422)).toHaveLength(30);
    expect(statuses.filter((s) => s >= 500)).toHaveLength(0);
    expect(await balanceOf(wallet)).toBe(0);
  });

  it('même clé d’idempotence envoyée en parallèle : un seul mouvement d’argent', async () => {
    const from = await createWallet('+2290100000002');
    const to = await createWallet('+2290100000003');
    await deposit(from, 5_000);

    const idempotencyKey = 'virement-parallele-unique';
    const responses = await Promise.all(
      Array.from({ length: 15 }, () =>
        post('/transfers')
          .set('Idempotency-Key', idempotencyKey)
          .send({ fromWalletId: from, toWalletId: to, amount: 700 }),
      ),
    );

    expect(responses.every((r) => r.status === 201)).toBe(true);
    expect(new Set(responses.map((r) => r.body.id)).size).toBe(1);
    expect(await balanceOf(from)).toBe(4_300);
    expect(await balanceOf(to)).toBe(700);
  });

  it('virements dans les deux sens en parallèle : aucun interblocage, total conservé', async () => {
    const a = await createWallet('+2290100000004');
    const b = await createWallet('+2290100000005');
    await deposit(a, 5_000);
    await deposit(b, 5_000);

    const statuses = await fire(
      Array.from({ length: 40 }, (_, i) => () =>
        post('/transfers').send(
          i % 2 === 0
            ? { fromWalletId: a, toWalletId: b, amount: 100 }
            : { fromWalletId: b, toWalletId: a, amount: 100 },
        ),
      ),
    );

    expect(statuses.filter((s) => s >= 500)).toHaveLength(0);
    expect(statuses.every((s) => s === 201)).toBe(true);
    expect((await balanceOf(a)) + (await balanceOf(b))).toBe(10_000);
  });

  it('réglage du plafond pendant des retraits : le solde n’est jamais réécrit avec une valeur périmée', async () => {
    const wallet = await createWallet('+2290100000007');
    await deposit(wallet, 50_000);

    const statuses = await fire([
      ...Array.from({ length: 20 }, () => () =>
        post(`/wallets/${wallet}/withdrawals`).send({ amount: 1_000 }),
      ),
      ...Array.from({ length: 10 }, (_, i) => () =>
        request(server)
          .put(`/wallets/${wallet}/daily-limit`)
          .set('X-Api-Key', key)
          .send({ limit: 900_000 + i }),
      ),
    ]);

    expect(statuses.filter((s) => s >= 500)).toHaveLength(0);
    expect(await balanceOf(wallet)).toBe(30_000);
    const check = (await get(`/wallets/${wallet}/ledger-balance`).expect(200)).body;
    expect(check.consistent).toBe(true);
  });

  it('même numéro créé en parallèle : un seul portefeuille, les autres reçoivent un conflit', async () => {
    const phone = '+2290100000008';
    const statuses = await fire(
      Array.from({ length: 10 }, () => () =>
        post('/wallets').send({ ownerName: 'Titulaire doublon', phone }),
      ),
    );

    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(9);
    expect(statuses.filter((s) => s >= 500)).toHaveLength(0);
  });

  it('plafond journalier en parallèle : le total sorti ne dépasse jamais la limite', async () => {
    const wallet = await createWallet('+2290100000006', 5_000);
    await deposit(wallet, 100_000);

    const statuses = await fire(
      Array.from({ length: 30 }, () => () =>
        post(`/wallets/${wallet}/withdrawals`).send({ amount: 1_000 }),
      ),
    );

    expect(statuses.filter((s) => s === 201)).toHaveLength(5);
    expect(statuses.filter((s) => s >= 500)).toHaveLength(0);
    expect(await balanceOf(wallet)).toBe(95_000);
  });
});
