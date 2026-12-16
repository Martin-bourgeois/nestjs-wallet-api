const baseUrl = (process.env.API_URL ?? 'http://localhost:3001').replace(/\/$/, '');
const apiKey = process.env.API_KEY;
const suffix = String(Date.now()).slice(-8);

if (!apiKey) {
  console.error('Définissez API_KEY avec une clé du rôle treasurer (voir API_KEYS dans docker-compose.yml).');
  process.exit(1);
}

async function post(path, body, headers = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': apiKey, ...headers },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}: ${JSON.stringify(result)}`);
  }
  return result;
}

async function get(path) {
  const response = await fetch(`${baseUrl}${path}`, { headers: { 'X-Api-Key': apiKey } });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}: ${JSON.stringify(result)}`);
  }
  return result;
}

const cooperative = await post('/wallets', {
  ownerName: 'Coopérative de Djougou',
  phone: `+22901${suffix}`,
});
const awa = await post('/wallets', {
  ownerName: 'Awa Dossou',
  phone: `+22902${suffix}`,
});
const kossi = await post('/wallets', {
  ownerName: 'Kossi Kpédji',
  phone: `+22903${suffix}`,
});

// Identité confirmée par la caisse : un portefeuille non vérifié ne peut pas recevoir de paiement
for (const wallet of [cooperative, awa, kossi]) {
  await post(`/wallets/${wallet.id}/verification`, { ownerName: wallet.ownerName });
}

await post(`/wallets/${cooperative.id}/deposits`, {
  amount: 5000000,
  reference: 'DEMO-FUNDING',
});
await post(
  '/transfers',
  {
    fromWalletId: cooperative.id,
    toWalletId: awa.id,
    amount: 19500,
    reference: 'Soja 65 kg',
  },
  { 'Idempotency-Key': `demo-awa-${suffix}` },
);
await post(
  '/transfers',
  {
    fromWalletId: cooperative.id,
    toWalletId: kossi.id,
    amount: 21963,
    reference: 'Maïs 125.5 kg',
  },
  { 'Idempotency-Key': `demo-kossi-${suffix}` },
);

// Relecture de l'état réel (après vérification et virements), pas des réponses de création
const summarize = async (wallet) => {
  const current = await get(`/wallets/${wallet.id}`);
  return { id: current.id, ownerName: current.ownerName, balance: current.balance, verified: current.verifiedAt !== null };
};

console.log(
  JSON.stringify(
    {
      api: baseUrl,
      cooperative: await summarize(cooperative),
      producers: [await summarize(awa), await summarize(kossi)],
    },
    null,
    2,
  ),
);
