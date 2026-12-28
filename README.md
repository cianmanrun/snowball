# Snowball launch operations

This repository separates three capabilities. Publishing the mint does not grant permission to spend funds.

| Component | Role |
| --- | --- |
| [GitHub Pages](https://cianmanrun.github.io/snowball/) | Public interface, calculator and pre-launch state |
| [Launch configuration](https://github.com/cianmanrun/snowball/blob/launch/config.json) | Public mint, start slot and optional HTTPS data origin. Only repository writers can update it. |
| [Node worker](engine/worker.cjs) | Read-only observer by default. Execution requires a local mint-bound mandate and a dedicated signer. |

## Before launch

Use Node 24 with npm. From the engine directory run `npm ci --ignore-scripts`, `npm test`, and `npm run check`. The last command checks the Solana mainnet genesis and reads the public configuration. It does not sign. The lockfile uses an unsigned byte-layout adapter in place of a vulnerable native dependency. Node 24 reports its SQLite module as experimental.

Start `npm start` to wait for the launch configuration or use `node --env-file=.env worker.cjs` with a private local environment file. Optional overrides are documented in [the example](engine/.env.example). Place the database on persistent storage, with access restricted to the operator. The worker exposes a loopback GET-only API on port 8826. No browser or HTTP endpoint can select a trading key or approve an order. Run one worker per ledger. Do not place a ledger inside the web root.

### Publish the mint

From a trusted workstation with GitHub CLI access run `node launch.cjs MINT`. This checks the mint, decimals, freeze authority, Pump curve, SOL quote and canonical pool if graduated. Confirm the intended mint independently before publishing. The command writes to the launch branch with an expected file SHA. It will not replace a published address. The visible browser checks the config about every 2.2 seconds before launch, subject to caching, background tabs, rate limits and network delays. The Pump link is computed from the mint. A GitHub Pages rebuild is not needed. The read-only observer checks every five seconds and pins the first verified mint until restarted.

### Publish data

For a public installation use a persistent host, an HTTPS reverse proxy and a dedicated archive-capable Solana RPC. Expose only GET /api/state.json, /api/paid.json and /api/wallet/PUBLIC_KEY.json via TLS. Disable caching, limit requests, avoid logging wallet searches and leave /health local. Then run `node launch.cjs MINT https://YOUR-API-HOST` to bind the origin. Its response must be recent and match the mint. The browser rejects mismatched data. A local listener alone cannot serve visitors on GitHub Pages.

The API exposes the latest 30 rounds, 200 confirmed payouts and per-wallet results. The dashboard reports monitoring, paused or funding status. If an origin is absent, the purchase link may be active but rewards are inactive. No private API keys belong on the launch branch. The history starts at the launch checkpoint. Switching from observation to spending creates a separate ledger with no retroactive payouts.

## Funding and execution

Execution is disabled by default. Before enabling it, independently review the program, account ownership, mint and spending policy. Use a dedicated operator with recoverable credentials and no unrelated funds. The signer is a local Solana CLI keypair file outside the repo. Protect it with OS access controls. Do not share it in messages or upload it to GitHub. Review the approval and test with a limited balance before relying on unattended execution. This repository has not executed a live mainnet buyback or payout.

On a private machine set MODE to execute and bind both MINT and CONFIRM_MAINNET_MINT to the verified address. Set OPERATOR to the signer public key and FEE_SOURCE to the separate public address used to forward creator fees. Specify the signer path, reserve, slippage in basis points, per-order and lifetime lamport limits. There is no default spending budget. A first execution run starts at the current finalized tip. Check /health before funding. Leave START_SLOT unset. A remote CA change cannot turn on execution.

### Funding routes

The default transfer route accepts direct signed System transfers from FEE_SOURCE. This route relies on the sender to identify creator revenue. The alternative below uses verified Pump distributions and ignores ordinary deposits.

For a SOL-paired mint with a [Pump sharing configuration](https://github.com/pump-fun/pump-public-docs/blob/main/docs/instructions/CREATOR_FEE_SHARING.md), set FUNDING=pump-sharing, leave FEE_SOURCE blank and pin SHARE_BPS to the operator's allocation. For example, 10000 means all creator rewards. Confirm the recipient and percentage before committing the split. A direct creator vault shared across mints, cashback-only configuration or non-SOL pair is unsupported on this route.

1. Back up the dedicated key securely offline. Keep the signer and database outside the project and public directories. Deposit operating SOL separately. A 0.03 SOL reserve requires at least another 0.006 SOL in working balance. Actual account rent and network fees vary. Monitor the balance.
2. Run `node --env-file=PATH_TO_PRIVATE_ENV check-fees.cjs MINT` to validate the network, mint, allocation and balance. With sufficient balance it also simulates collection without signing. Without a mint it reports wallet readiness only.
3. In a private local configuration set MAX_TOTAL_LAMPORTS=received-fees to replenish the budget only from finalized receipts. MAX_BUY_LAMPORTS=sell-size then limits each order to the smaller of the qualifying sale and available credit, further bounded by available SOL above the operating buffer. Numeric limits still work. For collection alone set CLAIM_ONLY=yes and both numeric limits to 0.
4. Only after local approval set MODE=execute and bind MINT and CONFIRM_MAINNET_MINT to that exact coin. Start the worker with the private environment file. The public config and the signer are separate. A machine that is sleeping or offline will not process transactions.

At first activation the worker reads the mint-specific vault history before the live checkpoint. Each finalized system transfer from this vault to the configured operator counts once, including third-party triggers. The worker checks for accrued rewards roughly every 30 seconds when the transaction queue is idle. It builds the official SDK sweep, PumpSwap consolidation when applicable and distribution, checks the recipient list, and simulates the exact message. The minimum gross payout is 0.001 SOL with a positive simulated net. Failed checks never authorize a substitute payment. After three consecutive finalized collection failures the operator must investigate. The state API exposes credited lamports, count, recent signatures and collection status. Neither pending transactions nor estimated fees are spendable.

### Round rules

- A finalized sell of at least 0.5 SOL on the SOL Pump curve or canonical PumpSwap pool is eligible with at least 0.03 SOL of spendable credit. Signals older than 60 seconds are skipped. Further qualifying sells can add to the same open round.
- Only a signed direct trader with an unambiguous event and matching net token delta can take a spot. Program-owned routers, same-wallet multi-leg swaps, the operator, funding source and triggering sellers are excluded. The first five distinct eligible buyers of at least 0.1 SOL get one spot each. Thresholds use the decoded venue event, not the fee payer's wallet delta.
- The window closes when full or 60 seconds after the first qualifying buy. There is no countdown until the first buyer. Each buyer must hold for 60 seconds after their own trade. The worker checks mint-visible outflows and rechecks the credited token account before payment. Unchecked transfers from unrelated secondary accounts may be invisible. A different wallet is not proof of a different person.
- Shares use entry SOL weights. The upper bound is 20% of raw tokens acquired in that buy. Rounding dust, forfeited and excess tokens roll forward into a later funded round. The calculator is illustrative. Current rules make no price or return guarantee.
- A preflight simulation must succeed. The SQLite outbox persists signed bytes before transmission. Retries reuse the same bytes. Finalized signatures plus actual token balance changes determine receipts. An ambiguous expired signature or a failed payout stops that queue until reviewed. Never delete the ledger or sign a replacement without reconciliation.

## Launch rehearsal and supervised publishing

Use the engine directory and Node 24. The following checks do not sign or publish.

- `npm test` covers deterministic order, funding provenance, duplicate delivery, restart, reserve constraints and publication guards. Transactions in the offline suite use ephemeral test identities.
- `python -B test/smoke.py` uses Python Playwright with installed Chrome. All browser traffic is intercepted, including mint changes and the reward service. This exercises both viewport sizes, downtime, wallet results and payout history without changing public data.
- `node --env-file=PRIVATE_ENV operate.cjs --check` reads the GitHub launch branch, the mainnet wallet and the optional local mint. A blank mint returns ready=false.
- `node --env-file=PRIVATE_ENV rehearse.cjs CURVE_REFERENCE_MINT POOL_REFERENCE_MINT` builds unsigned transactions from public data. It checks a simulated fill, then simulates a combined purchase and one-unit token transfer to an ephemeral recipient. The sample needs a liquid SOL pair. Quotes can expire or fail slippage checks.
- `node relay.cjs --probe` tests a disposable HTTPS tunnel with only a random challenge attached. No worker is required. The probe closes the tunnel when it exits.

For an approved launch, pin both local mint fields, enable execution locally, and provide PUBLIC_ORIGIN pointing to a dedicated HTTPS reverse proxy. Alternatively TEMPORARY_RELAY=yes explicitly selects a temporary cloudflared endpoint. Run `node --env-file=PRIVATE_ENV operate.cjs --run`. This command can move real funds and update the public launch branch. Keep the process running. Do not also run a second worker for this ledger. The local signer is never uploaded. Only the three public JSON paths are proxied in temporary mode. The supervisor publishes the URL after the worker and remote response match the approved mint. It attempts to replace a dropped temporary endpoint without restarting execution. A public config cannot choose a mint for the signer.

Temporary tunnels do not guarantee uptime. Use stable hosting, a named HTTPS origin and an archive-capable private RPC for sustained production traffic. Public endpoint issues can delay public updates even when the local executor is healthy. A new release requires an operator to verify the local configuration after a machine restart.

## Maintenance

Create a file named PAUSE inside DATA_DIR to stop new submissions. Previously submitted transactions may still finalize. Stop the process before backing up both database and outbox. Do not run two independent execution databases against the same wallet. Watch slot lag, pending orders, account reserves, signer access and RPC rate limits. On any anomaly stop the process and compare the outbox signature with finalized chain history. The worker deliberately has no remote cash-out, key export or manual retry endpoint.

## Rebuild the site

Run `python -B build_pages.py` from the repository root and commit docs with the source edits. The UI keeps the reference typography, layout and calculator. Pixel art and text live in snow_art.py, snow_copy.py and snow.css. Use render_brand.py with Playwright and Chrome to regenerate preview art. docs/snowball.js handles public config and read-only data. The site directory and original launcher remain the unmodified reference archive. No previous payouts or wallet history are used in Snowball.
