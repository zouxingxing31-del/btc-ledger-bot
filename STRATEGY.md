# Strategy

The bot starts 100% in BTC and treats holding BTC as the benchmark: the score is
final BTC × (1 − worst drawdown), so every trade must be expected to beat simply
keeping the BTC, after the 0.3% fee charged on each side and after the drawdown a
position's mark-to-market dip adds while it is open.

## What it watches

Only relative prices: each asset's close quoted in BTC. For every asset it keeps the
close history and computes

- **4h momentum** — close ÷ close 16 candles ago − 1
- **1h momentum** — close ÷ close 4 candles ago − 1
- **volatility** — standard deviation of the last 16 per-candle log returns

## Entry (all conditions, on the candidate asset's own candle)

- the bot is fully in BTC, with no order waiting to fill, and is past its
  post-exit cooldown (12 lines);
- the asset's 4h momentum is at least **+2.5%** and its 1h momentum is positive;
- the asset's 4h momentum is the highest of ETH, SOL and RAY (only the leader);
- volatility is not extreme (stdev ≤ 0.010 per candle);
- **the full set of conditions above also held on this asset's previous candle**
  (signal persistence, see below).

It then buys **20% of total holdings** in that one asset. The order fills at the
open of the asset's next candle.

Why persistence: a decision is made on a close and fills at the *next* candle's
open, so a signal that exists on only one close is the weakest kind there is —
it is how a bot buys the top of a one-candle spike. In the practice window two
of the original four entries were stopped out within a few candles of filling.
Requiring one confirming candle costs 15 minutes of a genuine move and filters
out spikes that do not persist; if the signal is gone on the next candle,
nothing is bought and nothing is paid. The filter is structural (the minimum
confirmation, two candles), not a fitted price level.

## Exit (any condition, on the held asset's own candle) — sell 100% back to BTC

- **stop:** the close is at least 1.0% below the fill price;
- **momentum fade:** 1h momentum is negative and 4h momentum is below −0.2%;
- **time stop:** 48 candles (12h) held with less than +0.3% gain over the fill price.

## Fallback (the competition's bar)

An entry needs at least one filled trade to be eligible for a prize. If no trade
has filled 48 hours into the run, the bot buys 20% in the leading asset when its
4h momentum is non-negative and its 1h momentum is positive; after 60 hours it
takes the leader regardless of momentum. A fallback position uses a tighter time
stop (8 candles, 2h) with the same stop and momentum-fade exits.

## Bookkeeping

The bot keeps an exact mini-ledger using the harness's own integer formulas
(spend = ⌊E × pct / 100⌋, quantities and proceeds floored the same way, fee factor
9970/10000), so it always knows its BTC balance, position quantities, the pending
order and its fill price. An order is treated as filled only when the asset's next
candle closes exactly one step after the deciding candle; otherwise it was
rejected and the state is left unchanged. Decisions depend only on the candles
seen so far — no randomness, no wall clock, no network — so two runs over the
same candles answer identically.

## Parameters

| parameter | value |
| --- | --- |
| entry 4h momentum | +2.5% |
| entry confirmation | signal on 2 consecutive candles |
| position size | 20% of total holdings |
| stop below fill price | 1.0% |
| momentum-fade exit | 1h < 0 and 4h < −0.2% |
| time stop | 48 candles, gain < +0.3% |
| volatility cap | 0.010 stdev per candle |
| cooldown after exit | 12 lines |
| fallback | armed at 48h (relaxed at 60h), 20%, 8-candle time stop |

Parameters were chosen on the first half of the practice window (steps 0–143) and
validated unchanged on the second half (steps 144–287); see README.md for the
backtest numbers.
