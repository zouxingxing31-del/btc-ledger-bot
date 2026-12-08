// BTC Ledger entry: a conservative relative-momentum bot for the btc-ledger/v1 harness.
//
// It starts 100% in BTC and stays there unless one of ETH, SOL or RAY shows a strong,
// confirmed move against BTC: 4-hour momentum (16 candles) of at least +2.5% with the
// 1-hour momentum (4 candles) also positive, the asset leading the other two, and
// recent volatility not extreme. It then buys 20% of total holdings in that one asset.
// It sells everything back to BTC when the momentum fades (1h momentum negative while
// 4h momentum is below -0.2%), when the close falls 1.0% under the fill price, or after
// 12 hours without progress. An entry signal must appear on two consecutive candles
// of the asset before it is acted on, so a one-candle spike is never bought. If no trade has filled 48 hours into the run, a fallback
// takes a small 20% position in the leading asset so the entry meets the competition's
// bar of at least one filled trade; its time stop is tighter (2 hours).
//
// The score is final BTC x (1 - worst drawdown), so the bot trades rarely on purpose:
// every round trip pays 0.3% on each side, and a position's mark-to-market dip counts
// against the score even before it is sold. Holding BTC is the benchmark to beat.
//
// The bot keeps an exact mini-ledger (the harness's own integer formulas) so it always
// knows its BTC balance, quantities, pending order and entry price. Decisions are a
// pure function of the candles seen so far: no randomness, no clock, no network, so
// two runs over the same candles answer identically.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle per line on stdin, quoted in BTC
// (prices are decimal integer strings in pBTC per whole unit); answer each line with
// exactly one decision line, {"action":"hold"} | {"action":"buy","pct":N} |
// {"action":"sell","pct":N}, N a whole number 20..100. An order fills at the open of
// the asset's next candle; an order whose asset has no candle at the next step is
// rejected, which the bot detects from the next line's timestamp.
//
// One file, no imports, erasable TypeScript: the grader runs `node /bot/main.ts`
// (node22) with this directory mounted at /bot.

const STEP_MS = 900_000;
const PBTC = 10n ** 12n;
const QTY = 10n ** 12n;

// Strategy parameters (chosen on the first half of the practice window, validated on
// the second half; see README.md and STRATEGY.md).
const ENTRY_MOM = 0.025; // 4h relative momentum needed to enter
const BUY_PCT = 20; // position size, % of total holdings
const STOP_PCT = 0.01; // exit if the close falls this far below the fill price
const EXIT_MOM16 = -0.002; // exit if 4h momentum drops below this while 1h momentum < 0
const VOL_CAP = 0.01; // skip entries when the per-candle stdev of the last 16 returns exceeds this
const TIME_STEPS = 48; // 12h no-progress time stop, in the asset's candles
const TIME_GAIN = 0.003; // "progress" means at least this gain over the fill price
const COOLDOWN_LINES = 12; // lines to wait after an exit before a new entry
const FALLBACK_MS = 48 * 3_600_000; // arm the fallback 48h after the first line
const FALLBACK2_MS = 60 * 3_600_000; // after 60h, take the leader whatever its momentum
const FB_TIME_STEPS = 8; // the fallback position's time stop (2h)

const HOLD = '{"action":"hold"}';

interface Candle {
  asset: string;
  t: number;
  o: bigint;
  c: bigint;
}

interface Pending {
  asset: string;
  side: 'buy' | 'sell';
  amount: bigint; // a buy's spend in pBTC
  qty: bigint; // a sell's quantity (10^-12 units)
  t: number; // the deciding line's close time
  fallback: boolean;
}

interface Position {
  asset: string;
  entryPrice: bigint;
  peak: bigint;
  fallback: boolean;
}

const value = (q: bigint, p: bigint): bigint => (q * p) / QTY;
const afterFee = (x: bigint): bigint => (x * 9970n) / 10000n;

class Bot {
  private closes = new Map<string, bigint[]>();
  private latest = new Map<string, bigint>();
  private qty = new Map<string, bigint>();
  private entryIndex = new Map<string, number>();
  private btc: bigint = PBTC;
  private pending: Pending | null = null;
  private position: Position | null = null;
  private tradesFilled = 0;
  private armedAsset: string | null = null; // asset whose entry signal fired on its last candle
  private t0: number | null = null;
  private nLines = 0;
  private cooldownUntil = -1;

  private equity(): bigint {
    let e = this.btc;
    for (const [a, q] of this.qty) if (q > 0n) e += value(q, this.latest.get(a)!);
    return e;
  }

  private mom(asset: string, n: number): number | null {
    const h = this.closes.get(asset);
    if (h === undefined || h.length <= n) return null;
    return Number(h[h.length - 1]) / Number(h[h.length - 1 - n]) - 1;
  }

  private vol(asset: string, n = 16): number | null {
    const h = this.closes.get(asset);
    if (h === undefined || h.length <= n) return null;
    const rets: number[] = [];
    for (let i = h.length - n; i < h.length; i++) rets.push(Math.log(Number(h[i]) / Number(h[i - 1])));
    const m = rets.reduce((s, r) => s + r, 0) / n;
    return Math.sqrt(rets.reduce((s, r) => s + (r - m) * (r - m), 0) / n);
  }

  private flat(): boolean {
    if (this.pending !== null) return false;
    for (const q of this.qty.values()) if (q !== 0n) return false;
    return true;
  }

  decide(cd: Candle): string {
    this.nLines += 1;
    if (this.t0 === null) this.t0 = cd.t;
    const a = cd.asset;

    // 1) Settle a pending order for this asset at this candle's open. It filled only
    //    when this candle is the very next step; a later one means it was rejected.
    if (this.pending !== null && this.pending.asset === a) {
      const pend = this.pending;
      this.pending = null;
      if (cd.t === pend.t + STEP_MS) {
        if (pend.side === 'buy') {
          const q = (afterFee(pend.amount) * QTY) / cd.o;
          if (q > 0n) {
            this.btc -= pend.amount;
            this.qty.set(a, (this.qty.get(a) ?? 0n) + q);
            this.tradesFilled += 1;
            this.position = { asset: a, entryPrice: cd.o, peak: cd.o, fallback: pend.fallback };
          }
        } else {
          const gross = value(pend.qty, cd.o);
          this.btc += afterFee(gross);
          this.qty.set(a, (this.qty.get(a) ?? 0n) - pend.qty);
          this.tradesFilled += 1;
          if ((this.qty.get(a) ?? 0n) === 0n && this.position !== null && this.position.asset === a) {
            this.position = null;
            this.cooldownUntil = this.nLines + COOLDOWN_LINES;
          }
        }
      }
    }

    // 2) Record the candle.
    let h = this.closes.get(a);
    if (h === undefined) this.closes.set(a, (h = []));
    h.push(cd.c);
    this.latest.set(a, cd.c);
    if (this.position !== null && this.position.asset === a && cd.c > this.position.peak) {
      this.position.peak = cd.c;
    }

    // 3) Manage an open position in this asset.
    if (this.position !== null && this.position.asset === a && this.pending === null) {
      const pos = this.position;
      const gain = Number(cd.c) / Number(pos.entryPrice) - 1;
      const held = h.length - 1 - (this.entryIndex.get(a) ?? 0);
      const m4 = this.mom(a, 4);
      const m16 = this.mom(a, 16);
      let exit = false;
      if (gain <= -STOP_PCT) exit = true;
      else if (m4 !== null && m16 !== null && m4 < 0 && m16 < EXIT_MOM16) exit = true;
      else {
        const limit = pos.fallback ? FB_TIME_STEPS : TIME_STEPS;
        if (held >= limit && gain < TIME_GAIN) exit = true;
      }
      if (exit) return this.sellAll(a, cd);
      return HOLD;
    }

    // 4) Entries: only fully flat, no pending order, past the cooldown.
    if (!this.flat() || this.nLines < this.cooldownUntil) return HOLD;
    const m16 = this.mom(a, 16);
    const m4 = this.mom(a, 4);
    if (m16 === null || m4 === null) return HOLD;
    for (const other of ['ETH', 'SOL', 'RAY']) {
      if (other === a) continue;
      const om = this.mom(other, 16);
      if (om !== null && om > m16) {
        if (this.armedAsset === a) this.armedAsset = null;
        return HOLD; // only the leader may be bought
      }
    }
    const v = this.vol(a);
    if (m16 >= ENTRY_MOM && m4 > 0 && v !== null && v <= VOL_CAP) {
      // Persistence filter: act only when the full entry signal is present on two
      // consecutive candles of this asset. A decision is made on a close and fills
      // at the next candle's open, so a signal that exists on a single close is the
      // weakest kind there is — it is how the bot buys the top of a one-candle
      // spike. (In the practice window two of the four entries were stopped out
      // within a few candles of filling.) Requiring one confirming candle costs
      // 15 minutes of a real move and filters spikes that do not persist; if the
      // signal is gone on the next candle, the arm is dropped and nothing is paid.
      if (this.armedAsset === a) {
        this.armedAsset = null;
        return this.buy(a, cd, BUY_PCT, false);
      }
      this.armedAsset = a;
      return HOLD;
    }
    if (this.armedAsset === a) this.armedAsset = null; // signal faded before it persisted

    // 5) Fallback: guarantee at least one filled trade (the competition's bar).
    if (this.tradesFilled === 0 && this.t0 !== null) {
      const elapsed = cd.t - this.t0;
      if (elapsed >= FALLBACK2_MS || (elapsed >= FALLBACK_MS && m16 >= 0 && m4 > 0)) {
        return this.buy(a, cd, 20, true);
      }
    }
    return HOLD;
  }

  private buy(a: string, cd: Candle, pct: number, fallback: boolean): string {
    const spend = (this.equity() * BigInt(pct)) / 100n;
    if (spend > this.btc) return HOLD; // the replay would reject it; stay flat instead
    this.pending = { asset: a, side: 'buy', amount: spend, qty: 0n, t: cd.t, fallback };
    // The fill candle will be the next one appended for this asset.
    this.entryIndex.set(a, (this.closes.get(a) as bigint[]).length);
    return `{"action":"buy","pct":${pct}}`;
  }

  private sellAll(a: string, cd: Candle): string {
    const q = this.qty.get(a) ?? 0n;
    if (q <= 0n) return HOLD;
    this.pending = { asset: a, side: 'sell', amount: 0n, qty: q, t: cd.t, fallback: false };
    return '{"action":"sell","pct":100}';
  }
}

/** Parse one input line; anything unreadable is answered with a hold, to stay in lockstep. */
function parseCandle(line: string): Candle | null {
  let x: unknown;
  try {
    x = JSON.parse(line);
  } catch {
    return null;
  }
  if (x === null || typeof x !== 'object') return null;
  const c = x as { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  if (typeof c.asset !== 'string' || !Number.isSafeInteger(c.t)) return null;
  if (typeof c.open !== 'string' || typeof c.close !== 'string') return null;
  if (!/^[0-9]{1,20}$/.test(c.open) || !/^[0-9]{1,20}$/.test(c.close)) return null;
  return { asset: c.asset, t: c.t as number, o: BigInt(c.open), c: BigInt(c.close) };
}

/** Every line of stdin, split on "\n" alone and decoded as UTF-8, as the baselines do. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

const bot = new Bot();
for await (const line of stdinLines()) {
  const cd = parseCandle(line);
  const answer = cd === null ? HOLD : bot.decide(cd);
  if (!process.stdout.write(answer + '\n')) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
