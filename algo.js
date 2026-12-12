/* SignalDesk — Algo strategies & trade simulator
   Needs js/engine.js (pivots, computeIndicators, scoreAt, tradeLevels).

   STRATEGY 1 — "Market Structure Breakout" (Smart Money Concepts)
   • Swing highs / lows are confirmed N candles later (no look-ahead).
   • BOS  (Break of Structure)      = candle CLOSES beyond the last swing in the trend direction → continuation.
   • CHoCH (Change of Character)   = candle CLOSES beyond the last swing against the trend    → reversal.
   • Entry on the close of the breaking candle, only if:
       – the candle is a real "displacement" (body ≥ 0.25 × ATR, closes in the trade direction)
       – optional trend filter: price on the right side of EMA 200
   • Stop loss: beyond the opposite swing (+0.2 ATR buffer), kept between 1 and 3 × ATR.
   • Targets: TP1 = 1R, TP2 = 2R, TP3 = 3R.  Exit at the chosen TP, at SL, or when an opposite signal appears.
   • Optional break-even: after TP1 is touched, the stop moves to entry.

   STRATEGY 2 — "Indicator Confluence" (same rules as the Trade Signal panel).
*/

const ALGO_DEFAULTS = { strategy:'SMC', sens:5, exit:'TP2', trend:true, be:true, reverse:true, feePct:0.05 };

/* ---------- Strategy 1: market structure ---------- */
function smcSignals(k, I, o){
  const len = +o.sens || 5;
  const P = pivots(I.h, I.l, len, len);
  const confH = new Map(), confL = new Map();             // pivot becomes known at bar i+len
  P.highs.forEach(p=>confH.set(p.i+len, p));
  P.lows.forEach(p=>confL.set(p.i+len, p));
  const sig = new Array(k.length).fill(null), breaks = [], swings = [];
  let hi=null, lo=null, trend=0;
  for (let j=0; j<k.length; j++){
    if (confH.has(j)){ const p=confH.get(j); hi={ i:p.i, p:p.p, broken:false }; swings.push({ i:p.i, p:p.p, high:true }); }
    if (confL.has(j)){ const p=confL.get(j); lo={ i:p.i, p:p.p, broken:false }; swings.push({ i:p.i, p:p.p, high:false }); }
    const a = I.atr[j]; if (!a) continue;
    const bar = k[j], body = Math.abs(bar.c-bar.o), ema = I.e200[j];
    const displacement = dir => body >= 0.25*a && (dir>0 ? bar.c>bar.o : bar.c<bar.o);
    const trendOk = dir => !o.trend || (ema!=null && (dir>0 ? bar.c>ema : bar.c<ema));

    if (hi && !hi.broken && bar.c > hi.p){
      hi.broken = true;
      const type = trend===-1 ? 'CHoCH' : 'BOS'; trend = 1;
      breaks.push({ bull:true, type, i0:hi.i, i1:j, p:hi.p });
      if (displacement(1) && trendOk(1))
        sig[j] = { dir:'BUY', type, sl: lo && lo.p < bar.c ? lo.p - 0.2*a : bar.c - 1.5*a };
    }
    if (lo && !lo.broken && bar.c < lo.p){
      lo.broken = true;
      const type = trend===1 ? 'CHoCH' : 'BOS'; trend = -1;
      breaks.push({ bull:false, type, i0:lo.i, i1:j, p:lo.p });
      if (displacement(-1) && trendOk(-1))
        sig[j] = { dir:'SELL', type, sl: hi && hi.p > bar.c ? hi.p + 0.2*a : bar.c + 1.5*a };
    }
  }
  return { sig, breaks, swings };
}

/* ---------- Strategy 2: indicator confluence (Trade Signal panel rules) ---------- */
function confluenceSignals(k, I){
  const P = pivots(I.h, I.l);
  const sig = new Array(k.length).fill(null);
  let prev = 'WAIT';
  for (let j=210; j<k.length; j++){
    const d = scoreAt(I,j).dir;
    if (d!==prev && d!=='WAIT') sig[j] = { dir:d, type:'Signal', sl: tradeLevels(k,I,P,j,d).sl };
    prev = d;
  }
  return { sig, breaks:[], swings:[] };
}

/* ---------- Trade simulator: one position at a time, candle by candle ---------- */
function simulateTrades(k, I, sig, o){
  const tgt = { TP1:0, TP2:1, TP3:2 }[o.exit] ?? 1, fee = (o.feePct ?? 0.05)/100;
  const trades = []; let pos = null;
  const exit = (j, price, why) => {
    const raw = pos.s*(price-pos.entry)/pos.risk;
    Object.assign(pos, { exitI:j, exitT:k[j].t, exitP:price, why, r: raw - pos.feeR });
    trades.push(pos); pos = null;
  };
  for (let j=1; j<k.length; j++){
    const b = k[j];
    // 1) manage the open trade with this candle's high/low (stop is checked first = conservative)
    if (pos && j > pos.i){
      const s = pos.s;
      const slHit  = s===1 ? b.l <= pos.sl : b.h >= pos.sl;
      const tgtHit = s===1 ? b.h >= pos.tgt : b.l <= pos.tgt;
      if (slHit) exit(j, pos.sl, pos.be ? 'BE' : 'SL');
      else if (tgtHit) exit(j, pos.tgt, 'TP'+(tgt+1));
      else {
        pos.hitTP = Math.max(pos.hitTP, pos.tp.filter(t=> s===1 ? b.h>=t : b.l<=t).length);
        if (o.be && !pos.be && tgt>0 && pos.hitTP>=1){ pos.sl = pos.entry; pos.be = true; }
      }
    }
    // 2) new signal on this candle's close
    const sg = sig[j];
    if (!sg) continue;
    if (pos && pos.dir!==sg.dir && o.reverse) exit(j, b.c, 'Reverse');
    if (!pos){
      const a = I.atr[j], s = sg.dir==='BUY' ? 1 : -1, entry = b.c;
      let risk = s*(entry - sg.sl);
      risk = Math.min(Math.max(isFinite(risk) ? risk : 1.5*a, 1.0*a), 3*a);     // 1–3 ATR
      const sl = entry - s*risk;
      const tp = [1,2,3].map(m=> entry + s*m*risk);
      pos = { dir:sg.dir, s, type:sg.type, i:j, t:b.t, entry, sl, sl0:sl, risk, tp, tgt:tp[tgt],
              be:false, hitTP:0, feeR: 2*fee*entry/risk };
    }
  }
  // stats (closed trades only)
  const n = trades.length, wins = trades.filter(t=>t.r>0).length;
  let cum=0, peak=0, dd=0, streak=0, maxStreak=0, gp=0, gl=0;
  trades.forEach(t=>{ cum+=t.r; peak=Math.max(peak,cum); dd=Math.max(dd,peak-cum);
    streak = t.r<=0 ? streak+1 : 0; maxStreak=Math.max(maxStreak,streak); if (t.r>0) gp+=t.r; else gl-=t.r; });
  return { trades, open:pos, stats:{ n, wins, winRate: n?wins/n*100:0, netR:cum, avgR:n?cum/n:0,
           pf: gl ? gp/gl : (gp?Infinity:0), maxDD:dd, maxStreak } };
}

/* ---------- Run a strategy on closed candles ---------- */
function runAlgo(k, opts={}){
  const o = { ...ALGO_DEFAULTS, ...opts };
  const I = computeIndicators(k);
  const S = o.strategy==='CONF' ? confluenceSignals(k, I) : smcSignals(k, I, o);
  const sim = simulateTrades(k, I, S.sig, o);
  return { ...sim, breaks:S.breaks, swings:S.swings, opts:o };
}

if (typeof module !== 'undefined') module.exports = { ALGO_DEFAULTS, smcSignals, confluenceSignals, simulateTrades, runAlgo };
