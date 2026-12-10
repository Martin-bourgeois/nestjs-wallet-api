import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp } from './test-app';

describe('Wallet API (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;

  beforeEach(async () => {
    ({ app } = await createTestApp());
    http = request(app.getHttpServer());
  });

  afterEach(async () => {
    await app.close();
  });

  const createWallet = async (phone: string, ownerName = 'Client test') =>
    (await http.post('/wallets').send({ ownerName, phone }).expect(201)).body;

  const balanceOf = async (id: string) => (await http.get(`/wallets/${id}`).expect(200)).body.balance;

  it('répond sur /health', async () => {
    await http.get('/health').expect(200, { status: 'ok' });
  });

  it('autorise le preflight Flutter Web depuis une origine locale configurée', async () => {
    const response = await http
      .options('/health')
      .set('Origin', 'http://localhost:8080')
      .set('Access-Control-Request-Method', 'GET')
      .expect(204);

    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:8080');
  });

  it('crée un portefeuille avec un solde nul', async () => {
    const wallet = await createWallet('+2290197000001', 'Aïcha Dossou');
    expect(wallet).toMatchObject({ ownerName: 'Aïcha Dossou', currency: 'XOF', balance: 0, status: 'ACTIVE' });
  });

  it('refuse un numéro mal formé et un numéro déjà utilisé', async () => {
    await http.post('/wallets').send({ ownerName: 'X', phone: '97000000' }).expect(400);
    await createWallet('+2290197000002');
    await http.post('/wallets').send({ ownerName: 'Y', phone: '+2290197000002' }).expect(409);
  });

  it('crédite le portefeuille lors d’un dépôt', async () => {
    const w = await createWallet('+2290197000003');
    const tx = (await http.post(`/wallets/${w.id}/deposits`).send({ amount: 10000, reference: 'MOMO-1' }).expect(201)).body;
    expect(tx).toMatchObject({ type: 'DEPOSIT', amount: 10000, toWalletId: w.id, fromWalletId: null });
    expect(await balanceOf(w.id)).toBe(10000);
  });

  it('refuse un montant nul, négatif ou décimal', async () => {
    const w = await createWallet('+2290197000004');
    for (const amount of [0, -500, 10.5]) {
      await http.post(`/wallets/${w.id}/deposits`).send({ amount }).expect(400);
    }
  });

  it('refuse un retrait supérieur au solde et ne modifie rien', async () => {
    const w = await createWallet('+2290197000005');
    await http.post(`/wallets/${w.id}/deposits`).send({ amount: 3000 }).expect(201);
    const res = await http.post(`/wallets/${w.id}/withdrawals`).send({ amount: 5000 }).expect(422);
    expect(res.body.message).toContain('Solde insuffisant');
    expect(await balanceOf(w.id)).toBe(3000);
  });

  it('transfère entre deux portefeuilles', async () => {
    const a = await createWallet('+2290197000006');
    const b = await createWallet('+2290197000007');
    await http.post(`/wallets/${a.id}/deposits`).send({ amount: 20000 }).expect(201);
    await http.post('/transfers').send({ fromWalletId: a.id, toWalletId: b.id, amount: 7500 }).expect(201);
    expect(await balanceOf(a.id)).toBe(12500);
    expect(await balanceOf(b.id)).toBe(7500);
  });

  it('refuse un transfert vers soi-même', async () => {
    const a = await createWallet('+2290197000008');
    await http.post('/transfers').send({ fromWalletId: a.id, toWalletId: a.id, amount: 100 }).expect(422);
  });

  it('ne débite pas deux fois une requête rejouée avec la même clé d’idempotence', async () => {
    const a = await createWallet('+2290197000009');
    const b = await createWallet('+2290197000010');
    await http.post(`/wallets/${a.id}/deposits`).send({ amount: 10000 }).expect(201);

    const send = () =>
      http
        .post('/transfers')
        .set('Idempotency-Key', 'transfert-abc-123')
        .send({ fromWalletId: a.id, toWalletId: b.id, amount: 4000 })
        .expect(201);

    const first = (await send()).body;
    const second = (await send()).body;
    expect(second.id).toBe(first.id);
    expect(await balanceOf(a.id)).toBe(6000);
    expect(await balanceOf(b.id)).toBe(4000);
  });

  it('rejette une clé d’idempotence réutilisée pour une autre opération', async () => {
    const a = await createWallet('+2290197000011');
    await http.post(`/wallets/${a.id}/deposits`).set('Idempotency-Key', 'k1').send({ amount: 1000 }).expect(201);
    await http.post(`/wallets/${a.id}/deposits`).set('Idempotency-Key', 'k1').send({ amount: 2000 }).expect(409);
  });

  it('garde le solde égal au grand livre (partie double)', async () => {
    const a = await createWallet('+2290197000012');
    const b = await createWallet('+2290197000013');
    await http.post(`/wallets/${a.id}/deposits`).send({ amount: 50000 }).expect(201);
    await http.post(`/wallets/${a.id}/withdrawals`).send({ amount: 12000 }).expect(201);
    await http.post('/transfers').send({ fromWalletId: a.id, toWalletId: b.id, amount: 8000 }).expect(201);

    for (const w of [a, b]) {
      const check = (await http.get(`/wallets/${w.id}/ledger-balance`).expect(200)).body;
      expect(check.consistent).toBe(true);
    }
    expect(await balanceOf(a.id)).toBe(30000);

    const history = (await http.get(`/wallets/${a.id}/transactions`).expect(200)).body;
    expect(history.map((t: { type: string }) => t.type).sort()).toEqual(['DEPOSIT', 'TRANSFER', 'WITHDRAWAL']);
  });

  it('renvoie 404 pour un portefeuille inconnu', async () => {
    await http.get('/wallets/7c0b8a1e-4a8d-4f4e-9a52-2f8f2a1b9c11').expect(404);
    await http
      .post('/wallets/7c0b8a1e-4a8d-4f4e-9a52-2f8f2a1b9c11/deposits')
      .send({ amount: 100 })
      .expect(404);
  });
});
