# btc-ledger-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A conservative relative-momentum trading bot for make.fun's **BTC Ledger**
bounty (harness `btc-ledger/v1`). It starts with 1 BTC of paper money and trades
ETH, SOL and RAY against BTC on 15-minute candles, paying a 0.3% fee per trade.
The score is final BTC × (1 − worst drawdown). Nothing trades for real.

The bot stays 100% in BTC unless one asset shows a strong confirmed move against
BTC (4h momentum ≥ +2.5%, 1h momentum positive, leading the other two, volatility
not extreme), buys 20% of total holdings in that asset, and sells back to BTC on a
1.0% stop, on momentum fade, or after 12h without progress. A fallback guarantees
at least one filled trade (the competition's eligibility bar) if no signal fires
in the first 48 hours. Full rules of the strategy: [STRATEGY.md](STRATEGY.md).

## Run it

```sh
node main.ts < candles.ndjson   # one decision line out per candle line in
```

One file, no dependencies, no network. The grader runs it as `node /bot/main.ts`
(node22); it reads candle lines from stdin until EOF and answers each with one
decision line on stdout.

## Backtest (practice window, 2026-12-01 → 2026-12-04, 288 steps)

Graded with the kit's own `grade-local` on the frozen practice dataset, and
cross-checked against an independent exact-integer replica of the house engine
(both agree to the pBTC):

| run | score (BTC) | final BTC | worst drawdown | trades | fees (BTC) |
| --- | --- | --- | --- | --- | --- |
| this bot, full window | 0.986979 | 0.996516 | 0.957% | 8 | 0.004778 |
| this bot, first half only (tuning) | 0.991460 | 0.995799 | 0.436% | 4 | 0.002387 |
| this bot, second half only (validation) | 0.993213 | 1.000719 | 0.750% | 4 | 0.002401 |
| house momentum baseline, full window | 0.620892 | 0.787967 | 21.203% | 440 | 0.232408 |
| hold (no trades; not prize-eligible) | 1.000000 | 1.000000 | 0% | 0 | 0 |

Parameters were picked on the first half and validated unchanged on the second;
the halves were each replayed standalone from 1 BTC. The final phase replays a
different, later window (2026-12-11 → 2026-12-14) that does not exist yet, so
these numbers describe the strategy's behaviour, not a promised result.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
