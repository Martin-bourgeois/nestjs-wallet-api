import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, TEST_API_KEYS } from './test-app';

/** Requêtes HTTP signées avec une clé API (en-tête X-Api-Key) */
function signedAs(agent: ReturnType<typeof request>, key: string) {
  return {
    get: (url: string) => agent.get(url).set('X-Api-Key', key),
    post: (url: string) => agent.post(url).set('X-Api-Key', key),
    put: (url: string) => agent.put(url).set('X-Api-Key', key),
    options: (url: string) => agent.options(url),
  };
}

describe('Wallet API (e2e)', () => {
  let app: INestApplication;
  // Par défaut, la caisse (rôle treasurer) : elle peut tout faire sur les portefeuilles
  let http: ReturnType<typeof signedAs>;

  beforeEach(async () => {
    ({ app } = await createTestApp());
    http = signedAs(request(app.getHttpServer()), TEST_API_KEYS.treasurer);
  });

  afterEach(async () => {
    await app.close();
  });

  /** Crée un portefeuille dont l'identité est vérifiée : il peut recevoir des paiements */
  const createWallet = async (phone: string, ownerName = 'Client test') => {
    const wallet = (await http.post('/wallets').send({ ownerName, phone }).expect(201)).body;
    await http.post(`/wallets/${wallet.id}/verification`).send({ ownerName }).expect(201);
    return wallet;
  };

  const createUnverifiedWallet = async (phone: string, ownerName = 'Client non vérifié') =>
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

  describe('authentification et rôles', () => {
    const anonymous = () => request(app.getHttpServer());

    it('laisse la sonde de santé accessible sans clé', async () => {
      await anonymous().get('/health').expect(200);
    });

    it('refuse toute requête sans clé ou avec une clé inconnue', async () => {
      await anonymous().post('/wallets').send({ ownerName: 'X', phone: '+2290197000020' }).expect(401);
      await anonymous()
        .get('/wallets/7c0b8a1e-4a8d-4f4e-9a52-2f8f2a1b9c11')
        .set('X-Api-Key', 'clé-inventée')
        .expect(401);
    });

    it('permet à un agent de créer un portefeuille mais pas de mouvement d’argent', async () => {
      const agent = signedAs(request(app.getHttpServer()), TEST_API_KEYS.agent);
      const wallet = (await agent.post('/wallets').send({ ownerName: 'Agent', phone: '+2290197000021' }).expect(201)).body;

      await agent.post(`/wallets/${wallet.id}/deposits`).send({ amount: 1000 }).expect(403);
      await agent.post('/transfers').send({ fromWalletId: wallet.id, toWalletId: wallet.id, amount: 1 }).expect(403);
      expect((await agent.get(`/wallets/${wallet.id}`).expect(200)).body.balance).toBe(0);
    });

    it('permet à l’administrateur de tout faire', async () => {
      const admin = signedAs(request(app.getHttpServer()), TEST_API_KEYS.admin);
      const wallet = (await admin.post('/wallets').send({ ownerName: 'Admin', phone: '+2290197000022' }).expect(201)).body;
      await admin.post(`/wallets/${wallet.id}/deposits`).send({ amount: 500 }).expect(201);
    });
  });

  describe('vérification d’identité (D1)', () => {
    it('refuse un paiement vers un portefeuille non vérifié, sans rien débiter', async () => {
      const coop = await createWallet('+2290197000030', 'Coopérative');
      const producer = await createUnverifiedWallet('+2290197000031', 'Awa Dossou');
      await http.post(`/wallets/${coop.id}/deposits`).send({ amount: 5000 }).expect(201);

      const res = await http
        .post('/transfers')
        .send({ fromWalletId: coop.id, toWalletId: producer.id, amount: 1000 })
        .expect(422);
      expect(res.body.message).toContain('pas d’identité vérifiée');
      expect(await balanceOf(coop.id)).toBe(5000);
    });

    it('vérifie le titulaire malgré la casse et les accents, mais refuse un autre nom', async () => {
      const w = await createUnverifiedWallet('+2290197000032', 'Aïcha Dossou');
      await http.post(`/wallets/${w.id}/verification`).send({ ownerName: 'Koffi Mensah' }).expect(422);
      const verified = (await http.post(`/wallets/${w.id}/verification`).send({ ownerName: '  aicha   DOSSOU ' }).expect(201)).body;
      expect(verified.verifiedAt).not.toBeNull();
    });
  });

  describe('plafond journalier (D2, D3)', () => {
    it('refuse la sortie qui dépasse le plafond et laisse le solde intact', async () => {
      const coop = await createWallet('+2290197000033', 'Coopérative plafonnée');
      const producer = await createWallet('+2290197000034', 'Producteur');
      await http.post(`/wallets/${coop.id}/deposits`).send({ amount: 100000 }).expect(201);
      await http.put(`/wallets/${coop.id}/daily-limit`).send({ limit: 30000 }).expect(200);

      await http.post('/transfers').send({ fromWalletId: coop.id, toWalletId: producer.id, amount: 20000 }).expect(201);
      const res = await http
        .post('/transfers')
        .send({ fromWalletId: coop.id, toWalletId: producer.id, amount: 15000 })
        .expect(422);
      expect(res.body.message).toContain('Plafond journalier dépassé');
      expect(await balanceOf(coop.id)).toBe(80000);
    });

    it('retire le plafond quand la limite est mise à null', async () => {
      const w = await createWallet('+2290197000035');
      await http.put(`/wallets/${w.id}/daily-limit`).send({ limit: 1000 }).expect(200);
      await http.put(`/wallets/${w.id}/daily-limit`).send({ limit: null }).expect(200);
      await http.post(`/wallets/${w.id}/deposits`).send({ amount: 5000 }).expect(201);
      await http.post(`/wallets/${w.id}/withdrawals`).send({ amount: 5000 }).expect(201);
    });
  });

  describe('remboursements (E1, E2)', () => {
    const setup = async () => {
      const coop = await createWallet('+2290197000036', 'Coopérative remboursements');
      const producer = await createWallet('+2290197000037', 'Producteur remboursé');
      await http.post(`/wallets/${coop.id}/deposits`).send({ amount: 50000 }).expect(201);
      const payment = (
        await http.post('/transfers').send({ fromWalletId: coop.id, toWalletId: producer.id, amount: 10000 }).expect(201)
      ).body;
      return { coop, producer, payment };
    };

    it('rembourse un transfert par une écriture inverse, sans effacer le paiement d’origine', async () => {
      const { coop, producer, payment } = await setup();
      const refund = (await http.post(`/transactions/${payment.id}/refunds`).send({ reference: 'Pesée erronée' }).expect(201)).body;

      expect(refund).toMatchObject({ type: 'REFUND', amount: 10000, fromWalletId: producer.id, toWalletId: coop.id, refundOfId: payment.id });
      expect(await balanceOf(coop.id)).toBe(50000);
      expect(await balanceOf(producer.id)).toBe(0);
      const original = (await http.get(`/transactions/${payment.id}`).expect(200)).body;
      expect(original).toMatchObject({ type: 'TRANSFER', amount: 10000, refundedAmount: 10000 });
    });

    it('ne rembourse jamais plus que le montant payé, et ne rembourse pas deux fois le reste', async () => {
      const { payment } = await setup();
      await http.post(`/transactions/${payment.id}/refunds`).send({ amount: 6000 }).expect(201);

      const tooMuch = await http.post(`/transactions/${payment.id}/refunds`).send({ amount: 5000 }).expect(422);
      expect(tooMuch.body.message).toContain('il reste 4000 XOF');

      await http.post(`/transactions/${payment.id}/refunds`).expect(201);
      const again = await http.post(`/transactions/${payment.id}/refunds`).expect(422);
      expect(again.body.message).toContain('déjà entièrement remboursé');
    });

    it('ne rejoue pas un remboursement avec la même clé d’idempotence', async () => {
      const { coop, payment } = await setup();
      const send = () =>
        http.post(`/transactions/${payment.id}/refunds`).set('Idempotency-Key', 'remb-1').send({ amount: 2500 }).expect(201);
      const first = (await send()).body;
      const second = (await send()).body;
      expect(second.id).toBe(first.id);
      expect(await balanceOf(coop.id)).toBe(40000 + 2500);
    });

    it('refuse de rembourser un dépôt ou un retrait', async () => {
      const w = await createWallet('+2290197000039');
      const deposit = (await http.post(`/wallets/${w.id}/deposits`).send({ amount: 1000 }).expect(201)).body;
      const res = await http.post(`/transactions/${deposit.id}/refunds`).expect(422);
      expect(res.body.message).toContain('Seul un transfert');
    });

    it('réserve le remboursement aux rôles caisse et administrateur', async () => {
      const { payment } = await setup();
      const agent = signedAs(request(app.getHttpServer()), TEST_API_KEYS.agent);
      await agent.post(`/transactions/${payment.id}/refunds`).expect(403);
    });
  });

  describe('journal des contrôles (D4)', () => {
    it('journalise une vérification refusée, un refus de plafond et un destinataire non vérifié', async () => {
      const coop = await createWallet('+2290197000050', 'Coopérative journal');
      const unverified = await createUnverifiedWallet('+2290197000051', 'Dossier incomplet');
      const producer = await createWallet('+2290197000052', 'Producteur journal');
      await http.post(`/wallets/${coop.id}/deposits`).send({ amount: 20000 }).expect(201);
      await http.put(`/wallets/${coop.id}/daily-limit`).send({ limit: 5000 }).expect(200);

      await http.post(`/wallets/${unverified.id}/verification`).send({ ownerName: 'Autre personne' }).expect(422);
      await http.post('/transfers').send({ fromWalletId: coop.id, toWalletId: unverified.id, amount: 100 }).expect(422);
      await http.post('/transfers').send({ fromWalletId: coop.id, toWalletId: producer.id, amount: 6000 }).expect(422);

      const events = (await http.get('/audit?limit=500').expect(200)).body as { kind: string; walletId: string }[];
      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'VERIFICATION_REJECTED', walletId: unverified.id }),
          expect.objectContaining({ kind: 'RECIPIENT_NOT_VERIFIED', walletId: unverified.id }),
          expect.objectContaining({ kind: 'DAILY_LIMIT_REFUSED', walletId: coop.id }),
        ]),
      );

      const onlyLimits = (await http.get('/audit?kind=DAILY_LIMIT_REFUSED').expect(200)).body;
      expect(onlyLimits.every((e: { kind: string }) => e.kind === 'DAILY_LIMIT_REFUSED')).toBe(true);
    });

    it('réserve le journal à la caisse et à l’administrateur', async () => {
      const agent = signedAs(request(app.getHttpServer()), TEST_API_KEYS.agent);
      await agent.get('/audit').expect(403);
    });
  });
});
