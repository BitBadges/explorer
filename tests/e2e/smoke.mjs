#!/usr/bin/env node
/**
 * Hermetic, agent-first Playwright E2E smoke suite for BitBadges Ping.pub Explorer.
 *
 * Modes:
 *   - Default (hermetic mock): spins up an in-process mock Cosmos LCD + Vite preview server.
 *   - Live/local chain: set EXPLORER_LCD_URL=http://127.0.0.1:1317 (and optionally EXPLORER_RPC_URL).
 *
 * Usage:
 *   npm run build-only && npm run test:smoke
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const require = createRequire(import.meta.url);

function loadPlaywright() {
  const candidates = [
    'playwright',
    'playwright-core',
    path.resolve(ROOT, '../../../bitbadges-monorepo/apps/frontend/node_modules/playwright'),
    path.resolve(ROOT, '../../bitbadges-monorepo/apps/frontend/node_modules/playwright'),
    path.resolve(ROOT, '../bitbadges-monorepo/apps/frontend/node_modules/playwright'),
  ];
  for (const mod of candidates) {
    try {
      return require(mod);
    } catch {}
  }
  throw new Error(
    'Playwright not found. Install it (`npm i -D playwright && npx playwright install chromium`) or run from the BitBadges workspace.'
  );
}

const SAMPLE_ADDR = 'bb19rl4cm2hmr8afy4kldpxz3fka4jguq0ala9wry';
const SAMPLE_VALOPER = 'bbvaloper19rl4cm2hmr8afy4kldpxz3fka4jguq0alh3c78m';

function createMockLcdServer() {
  const nowIso = new Date().toISOString();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const p = url.pathname;
    res.setHeader('content-type', 'application/json');
    res.setHeader('access-control-allow-origin', '*');

    const send = (obj) => res.end(JSON.stringify(obj));

    if (p.includes('/cosmos/base/tendermint/v1beta1/blocks/latest') || p.match(/\/cosmos\/base\/tendermint\/v1beta1\/blocks\/\d+/)) {
      return send({
        block_id: { hash: 'AABBCCDD' },
        block: {
          header: {
            chain_id: 'bitbadges-1',
            height: '13569062',
            time: nowIso,
            proposer_address: '11223344556677889900',
          },
          data: { txs: [] },
          last_commit: { signatures: [] },
        },
      });
    }
    if (p.includes('/cosmos/base/tendermint/v1beta1/node_info')) {
      return send({
        default_node_info: { network: 'bitbadges-1', moniker: 'bitbadges-mock' },
        application_version: { name: 'bitbadgeschaind', version: 'v37.0.0', cosmos_sdk_version: 'v0.55.1' },
      });
    }
    if (p.includes('/cosmos/bank/v1beta1/supply/by_denom')) {
      return send({ amount: { denom: 'abadge', amount: '100000000000000000000000000' } });
    }
    if (p.includes('/cosmos/bank/v1beta1/supply')) {
      return send({
        supply: [{ denom: 'abadge', amount: '100000000000000000000000000' }],
        pagination: { total: '1' },
      });
    }
    if (p.includes('/cosmos/bank/v1beta1/denoms_metadata')) {
      return send({
        metadatas: [
          {
            description: 'The native staking token of BitBadges.',
            denom_units: [
              { denom: 'abadge', exponent: 0, aliases: ['attobadge'] },
              { denom: 'badge', exponent: 18, aliases: ['BADGE'] },
            ],
            base: 'abadge',
            display: 'badge',
            name: 'BitBadges',
            symbol: 'BADGE',
          },
        ],
        pagination: { total: '1' },
      });
    }
    if (p.includes('/cosmos/bank/v1beta1/balances/')) {
      return send({
        balances: [{ denom: 'abadge', amount: '125000000000000000000' }],
        pagination: { total: '1' },
      });
    }
    if (p.includes('/cosmos/staking/v1beta1/params')) {
      return send({
        params: {
          unbonding_time: '1814400s',
          max_validators: 100,
          max_entries: 7,
          historical_entries: 10000,
          bond_denom: 'abadge',
        },
      });
    }
    if (p.includes('/cosmos/staking/v1beta1/pool')) {
      return send({
        pool: { not_bonded_tokens: '1000000000000000000000', bonded_tokens: '50000000000000000000000000' },
      });
    }
    if (p.includes('/cosmos/staking/v1beta1/validators')) {
      return send({
        validators: [
          {
            operator_address: SAMPLE_VALOPER,
            consensus_pubkey: { '@type': '/cosmos.crypto.ed25519.PubKey', key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' },
            jailed: false,
            status: 'BOND_STATUS_BONDED',
            tokens: '50000000000000000000000000',
            delegator_shares: '50000000000000000000000000.000000000000000000',
            description: { moniker: 'BitBadges Guardian', identity: '', website: '', details: '' },
            commission: { commission_rates: { rate: '0.050000000000000000', max_rate: '0.200000000000000000', max_change_rate: '0.010000000000000000' } },
          },
        ],
        pagination: { total: '1' },
      });
    }
    if (p.includes('/cosmos/mint/v1beta1/inflation')) return send({ inflation: '0.130000000000000000' });
    if (p.includes('/cosmos/mint/v1beta1/params')) {
      return send({
        params: {
          mint_denom: 'abadge',
          inflation_rate_change: '0.130000000000000000',
          inflation_max: '0.200000000000000000',
          inflation_min: '0.070000000000000000',
          goal_bonded: '0.670000000000000000',
          blocks_per_year: '15811200',
        },
      });
    }
    if (p.includes('/cosmos/slashing/v1beta1/params')) return send({ params: { signed_blocks_window: '10000', min_signed_per_window: '0.05', downtime_jail_duration: '600s', slash_fraction_double_sign: '0.05', slash_fraction_downtime: '0.01' } });
    if (p.includes('/cosmos/distribution/v1beta1/params')) return send({ params: { community_tax: '0.02', base_proposer_reward: '0.01', bonus_proposer_reward: '0.04', withdraw_addr_enabled: true } });
    if (p.includes('/cosmos/distribution/v1beta1/community_pool')) {
      return send({ pool: [{ denom: 'abadge', amount: '2500000000000000000000000.000000000000000000' }] });
    }
    if (p.includes('/cosmos/distribution/v1beta1/delegators/')) return send({ rewards: [], total: [] });
    if (p.includes('/cosmos/gov/v1/proposals') || p.includes('/cosmos/gov/v1beta1/proposals')) return send({ proposals: [], pagination: { total: '0' } });
    if (p.includes('/cosmos/gov/')) {
      return send({
        params: { min_deposit: [{ denom: 'abadge', amount: '10000000000000000000' }], voting_period: '604800s', quorum: '0.334', threshold: '0.500', veto_threshold: '0.334' },
        deposit_params: { min_deposit: [{ denom: 'abadge', amount: '10000000000000000000' }], max_deposit_period: '604800s' },
        voting_params: { voting_period: '604800s' },
        tally_params: { quorum: '0.334', threshold: '0.500', veto_threshold: '0.334' },
      });
    }
    if (p.includes('/cosmos/staking/v1beta1/delegations/')) return send({ delegation_responses: [], pagination: { total: '0' } });
    if (p.includes('/cosmos/staking/v1beta1/delegators/')) return send({ unbonding_responses: [], redelegation_responses: [], pagination: { total: '0' } });
    if (p.includes('/cosmos/auth/v1beta1/accounts/')) {
      return send({
        account: {
          '@type': '/cosmos.auth.v1beta1.BaseAccount',
          address: SAMPLE_ADDR,
          account_number: '1',
          sequence: '0',
        },
      });
    }
    if (p.includes('/cosmos/tx/v1beta1/txs')) return send({ tx_responses: [], txs: [], pagination: { total: '0' } });
    return send({});
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function waitForHttp(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  if (!existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('dist/index.html missing — run `npm run build-only` before `npm run test:smoke`.');
  }

  const { chromium } = loadPlaywright();
  const mockLcd = process.env.EXPLORER_LCD_URL ? null : await createMockLcdServer();
  const lcdTarget = process.env.EXPLORER_LCD_URL || mockLcd.url;
  const previewPort = Number(process.env.EXPLORER_PORT || 4179);
  const previewUrl = `http://127.0.0.1:${previewPort}`;

  const previewProc = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(previewPort), '--strictPort'], {
    cwd: ROOT,
    stdio: 'pipe',
  });

  let browser;
  try {
    await waitForHttp(previewUrl);
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();

    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.route('**/*', async (route) => {
      const url = route.request().url();
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        await route.continue();
        return;
      }
      if (parsed.protocol === 'https:' && parsed.hostname === 'lcd.bitbadges.io') {
        const target = `${lcdTarget}${parsed.pathname}${parsed.search}`;
        const resp = await fetch(target, { method: route.request().method() });
        const body = Buffer.from(await resp.arrayBuffer());
        await route.fulfill({
          status: resp.status,
          headers: { 'content-type': resp.headers.get('content-type') || 'application/json', 'access-control-allow-origin': '*' },
          body,
        });
        return;
      }
      if (parsed.hostname === 'api.coingecko.com' || parsed.hostname === 'metadata.ping.pub') {
        await route.fulfill({ status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: '{}' });
        return;
      }
      await route.continue();
    });

    const isMock = !process.env.EXPLORER_LCD_URL;
    const routes = [
      {
        name: 'Dashboard',
        path: '/BitBadges%20Mainnet',
        expectText: /13569062|BADGE|Supply/i,
        mockExpectText: /100,000,000[\s\S]*50,000,000[\s\S]*2\.5m BADGE/i,
      },
      {
        name: 'Staking',
        path: '/BitBadges%20Mainnet/staking',
        expectText: /BitBadges Guardian|Validators|Inflation/i,
        mockExpectText: /BitBadges Guardian[\s\S]*50,000,000/i,
      },
      {
        name: 'Supply',
        path: '/BitBadges%20Mainnet/supply',
        expectText: /BADGE|abadge/i,
        mockExpectText: /BADGE[\s\S]*100,000,000[\s\S]*abadge/i,
      },
      { name: 'Blocks', path: '/BitBadges%20Mainnet/block', expectText: /RECENT|Blocks/i },
      { name: 'Governance', path: '/BitBadges%20Mainnet/gov', expectText: /Voting|Passed|Proposals|Governance/i },
      {
        name: 'Params',
        path: '/BitBadges%20Mainnet/params',
        expectText: /bitbadges-1|staking/i,
        mockExpectText: /50M\/100M[\s\S]*abadge/i,
      },
      {
        name: 'Account',
        path: `/BitBadges%20Mainnet/account/${SAMPLE_ADDR}`,
        expectText: new RegExp(SAMPLE_ADDR),
        mockExpectText: /125\s+BADGE/i,
      },
    ];

    const failures = [];
    for (const r of routes) {
      await page.goto(`${previewUrl}${r.path}`, { waitUntil: 'networkidle', timeout: 25000 }).catch(() => {});
      await page.waitForTimeout(1500);
      const text = await page.evaluate(() => document.body?.innerText || '');
      const hasNaN = /\bNaN\b/.test(text);
      const hasSci = /\d+\.\d+e\+\d+/i.test(text);
      const matched = r.expectText.test(text) && (!isMock || !r.mockExpectText || r.mockExpectText.test(text));
      console.log(`[Explorer:${r.name}] len=${text.length} matched=${matched} NaN=${hasNaN} sci=${hasSci}`);
      if (text.length < 80 || hasNaN || hasSci || !matched) {
        failures.push({ name: r.name, len: text.length, matched, hasNaN, hasSci, snippet: text.replace(/\s+/g, ' ').slice(0, 220) });
      }
    }

    if (pageErrors.length > 0 || failures.length > 0) {
      console.error('EXPLORER SMOKE FAILED:', { pageErrors, failures });
      process.exitCode = 1;
    } else {
      console.log(`=== ALL ${routes.length} EXPLORER ROUTES PASSED WITH 0 PAGE ERRORS ===`);
    }
  } finally {
    if (browser) await browser.close();
    previewProc.kill('SIGTERM');
    if (mockLcd) mockLcd.server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
