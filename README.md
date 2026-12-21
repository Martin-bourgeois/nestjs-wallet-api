# Wallet API : portefeuille électronique en NestJS

![CI](https://github.com/Martin-bourgeois/nestjs-wallet-api/actions/workflows/ci.yml/badge.svg)

![Documentation interactive de l’API](docs/screenshots/swagger.png)

API REST de **portefeuille électronique** (type mobile money) : création de portefeuilles, dépôts, retraits et transferts en francs CFA.

Ce projet reprend les problèmes concrets d'un wallet en production. Chaque opération crée un débit et un crédit de même montant (comptabilité en partie double), si bien que le solde peut toujours être recalculé depuis le grand livre. Le débit est une mise à jour conditionnelle atomique (`balance >= montant`), sans verrou applicatif : le solde ne devient jamais négatif, même sous charge. Un client qui renvoie la même requête (coupure réseau, double clic) avec l'en-tête `Idempotency-Key` ne débite pas deux fois. Les montants sont des entiers en XOF, stockés en `BIGINT` : aucun flottant pour de l'argent.

> Projet de démonstration écrit par [Martin Gandigbe](https://linkedin.com/in/martin-gandigbe), chef de projet et chef de produit d'un portefeuille électronique agricole en production.

## Stack

NestJS 11 · TypeScript · TypeORM · PostgreSQL · Swagger (OpenAPI) · Jest + Supertest · Docker · GitHub Actions

## Démarrer

### Avec Docker (le plus simple)

```bash
docker compose up --build
```

L'API est publiée sur http://localhost:3001 et sa documentation interactive (Swagger) sur http://localhost:3001/docs. Le port **3001** de l'hôte évite les conflits avec
d'autres services locaux ; le port interne du conteneur reste 3000.
L'origine Flutter Web `http://localhost:8080` est autorisée pour le développement.

Pour créer des données de démonstration (coopérative approvisionnée, deux
producteurs et transferts), lancez après le démarrage de l'API :

```bash
npm run seed:demo
```

Le script affiche les identifiants créés ; il génère des numéros uniques à
chaque exécution. Pour une autre adresse d'API, utilisez `API_URL=...`.

### Sans Docker

```bash
cp .env.example .env    # renseigner DATABASE_URL vers votre PostgreSQL
npm install
npm run start:dev
```

## Exemple d'utilisation

```bash
# 1. Créer deux portefeuilles (clé agent ou caisse)
curl -X POST localhost:3001/wallets -H 'Content-Type: application/json' \
  -H 'X-Api-Key: <CLE_AGENT>' \
  -d '{"ownerName":"Aïcha Dossou","phone":"+2290197000001"}'

# 2. Dépôt de 10 000 XOF (clé caisse uniquement)
curl -X POST localhost:3001/wallets/<ID_A>/deposits -H 'Content-Type: application/json' \
  -H 'X-Api-Key: <CLE_CAISSE>' \
  -d '{"amount":10000,"reference":"MOMO-123"}'

# 3. Transfert idempotent de 4 000 XOF (rejouable sans risque, clé caisse)
curl -X POST localhost:3001/transfers -H 'Content-Type: application/json' \
  -H 'X-Api-Key: <CLE_CAISSE>' \
  -H 'Idempotency-Key: transfert-001' \
  -d '{"fromWalletId":"<ID_A>","toWalletId":"<ID_B>","amount":4000}'
```

## Authentification et rôles

Chaque requête doit porter une clé API dans l'en-tête `X-Api-Key`. Les clés sont fournies par la variable `API_KEYS`, au format `clé:rôle` séparé par des virgules :

| Rôle | Peut créer un portefeuille | Peut déposer, retirer, transférer | Peut consulter |
|---|:---:|:---:|:---:|
| `agent` | oui | non | oui |
| `treasurer` (caisse) | oui | oui | oui |
| `admin` | oui | oui | oui |

`GET /health` reste accessible sans clé. Sans `API_KEYS`, ou avec une clé inconnue, l'API répond `401` ; un rôle insuffisant donne `403`. Chaque clé est limitée à `RATE_LIMIT_PER_MINUTE` requêtes par minute (600 par défaut) : au-delà, l'API répond `429` avec un en-tête `Retry-After`. Le compteur est en mémoire, donc avec plusieurs instances il faut un compteur partagé (voir `RateLimiter` dans `src/rate-limit/`). Les clés de démonstration du `docker-compose.yml` sont publiques et doivent être remplacées avant toute mise en production.

## Endpoints

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/wallets` | Créer un portefeuille |
| GET | `/wallets/:id` | Consulter un portefeuille et son solde |
| GET | `/wallets/:id/transactions` | Historique des opérations |
| GET | `/wallets/:id/ledger-balance` | Contrôle d'intégrité : solde en cache vs grand livre |
| POST | `/wallets/:id/deposits` | Dépôt (cash-in) |
| POST | `/wallets/:id/withdrawals` | Retrait (cash-out) |
| POST | `/wallets/:id/verification` | Vérifier l'identité du titulaire (nom confirmé) |
| PUT | `/wallets/:id/daily-limit` | Fixer ou retirer le plafond journalier de sorties |
| POST | `/transfers` | Transfert entre portefeuilles (destinataire vérifié) |
| GET | `/transactions/:id` | Consulter une opération et le montant déjà remboursé |
| POST | `/transactions/:id/refunds` | Rembourser un transfert, en totalité ou en partie |
| GET | `/audit` | Journal des vérifications et refus automatiques (caisse, administrateur) |
| GET | `/health` | État de l'API (public) |

Codes d'erreur : `400` données invalides · `401` clé API absente ou inconnue · `403` rôle insuffisant · `404` introuvable · `409` numéro déjà utilisé ou clé d'idempotence réutilisée · `422` règle métier refusée (solde, plafond, destinataire non vérifié, remboursement impossible).

### Règles de contrôle

La vérification d'identité (D1) impose qu'un portefeuille ait confirmé son titulaire avant de recevoir un transfert ou un remboursement. Le nom confirmé doit correspondre au nom enregistré, sans tenir compte de la casse ni des accents. Le plafond journalier (D2, D3) borne la somme des sorties d'un portefeuille pour un jour UTC ; au-delà, l'opération est refusée et rien n'est modifié. Un remboursement (E1, E2) est une écriture inverse qui ne supprime jamais le transfert d'origine, et le total remboursé ne dépasse jamais le montant payé. Un rejeu avec la même `Idempotency-Key` renvoie le remboursement déjà créé.

## Modèle de données

```
wallets            transactions                 ledger_entries
-------            ------------                 --------------
id                 id                           id
owner_name         type (DEPOSIT|WITHDRAWAL|    transaction_id
phone (unique)           TRANSFER)              wallet_id (null = compte externe)
balance (cache)    amount                       direction (DEBIT|CREDIT)
status             from_wallet_id / to_wallet_id amount
                   idempotency_key (unique)
```

Pour chaque opération, la somme des débits est égale à la somme des crédits. Un dépôt débite le compte externe `EXTERNAL_CASH` et crédite le portefeuille. Un retrait fait l'inverse.

## Tests

```bash
npm run test:e2e
```

Les 32 tests e2e couvrent l'authentification, les rôles, la vérification, les plafonds, les remboursements et le journal. Ils tournent sur une base PostgreSQL **en mémoire** ([pg-mem](https://github.com/oguimbal/pg-mem)) : aucun serveur n'est nécessaire. Ils couvrent les validations, le solde insuffisant, les transferts, l'idempotence et la cohérence du grand livre.

## Concurrence

Des requêtes simultanées peuvent viser le même portefeuille au même instant. Six scénarios les lancent en parallèle contre une vraie base PostgreSQL :

| Scénario | Ce qu'il prouve |
|---|---|
| 50 retraits simultanés sur 20 000 XOF | exactement 20 réussissent, le solde ne devient jamais négatif |
| 15 virements simultanés avec la même clé d'idempotence | un seul mouvement d'argent, une seule transaction |
| 40 virements en sens opposés entre deux portefeuilles | aucun interblocage, le total reste constant |
| 30 retraits simultanés sous un plafond journalier | le total sorti ne dépasse jamais le plafond |
| 20 retraits et 10 réglages de plafond simultanés | le solde reste exact et le grand livre cohérent |
| 10 créations simultanées du même numéro | un seul portefeuille (201), les autres reçoivent 409 |

Les virements prennent les verrous des portefeuilles dans un **ordre unique** (identifiant croissant, `SELECT … FOR UPDATE`) avant toute écriture. Sans cette règle, deux virements en sens inverse s'interbloquaient : PostgreSQL annulait une requête et l'API répondait 500 (32 requêtes sur 40 dans nos mesures avant correction). Les débits restent des mises à jour conditionnelles, donc le solde est vérifié sur la dernière version de la ligne.

Les deux derniers scénarios ont révélé deux défauts corrigés depuis. La vérification d'identité et le réglage du plafond réécrivaient le portefeuille entier, avec le solde lu avant les retraits concurrents : 9 retraits disparaissaient du solde (39 000 XOF au lieu de 30 000). Désormais seule la colonne modifiée est écrite. La création d'un numéro déjà pris était une vérification préalable suivie d'une insertion ; la contrainte UNIQUE fait foi et renvoie 409.

```bash
docker run -d --name wallet-pg -e POSTGRES_USER=wallet -e POSTGRES_PASSWORD=wallet \
  -e POSTGRES_DB=wallet_test -p 5432:5432 postgres:16-alpine
PG_TEST_URL=postgres://wallet:wallet@localhost:5432/wallet_test npm run test:e2e -- concurrency
```

La base est recréée à chaque lancement : ne pointez pas `PG_TEST_URL` vers une base utile. La CI exécute ces tests dans un job dédié avec un service PostgreSQL.

## Pistes d'évolution

Les pistes suivantes restent ouvertes : webhooks d'opérateurs mobile money (FedaPay, MTN MoMo, Moov Money), authentification par JWT pour les producteurs, règles anti-fraude avancées (vitesse des opérations, montants inhabituels), et migrations TypeORM à la place de `synchronize`.

## Licence

MIT
