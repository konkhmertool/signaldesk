/* SignalDesk — indicator & signal engine (pure functions, no page access) */
/* ========================= INDICATOR ENGINE ========================= */
/*ENGINE-START*/
function ema(src, p){
  const out = new Array(src.length).fill(null); const k = 2/(p+1);
  let sum = 0;
  for (let i=0;i<src.length;i++){
    if (i < p){ sum += src[i]; if (i===p-1) out[i] = sum/p; continue; }
    out[i] = src[i]*k + out[i-1]*(1-k);
  }
  return out;
}
function rma(src, p){ // Wilder smoothing
  const out = new Array(src.length).fill(null); let sum = 0, n = 0;
  for (let i=0;i<src.length;i++){
    if (src[i]==null) continue;
    if (n < p){ sum += src[i]; n++; if (n===p) out[i] = sum/p; continue; }
    out[i] = (out[i-1]*(p-1) + src[i]) / p;
  }
  return out;
}
function rsi(close, p=14){
  const up=[null], dn=[null];
  for (let i=1;i<close.length;i++){ const d = close[i]-close[i-1]; up.push(Math.max(d,0)); dn.push(Math.max(-d,0)); }
  const au = rma(up,p), ad = rma(dn,p);
  return close.map((_,i)=> au[i]==null ? null : ad[i]===0 ? 100 : 100 - 100/(1+au[i]/ad[i]));
}
function macd(close, f=12, s=26, sig=9){
  const ef = ema(close,f), es = ema(close,s);
  const line = close.map((_,i)=> ef[i]!=null && es[i]!=null ? ef[i]-es[i] : null);
  const start = line.findIndex(v=>v!=null);
  const sigArr = new Array(close.length).fill(null);
  if (start >= 0){ const e = ema(line.slice(start), sig); e.forEach((v,j)=> sigArr[start+j]=v); }
  const hist = line.map((v,i)=> v!=null && sigArr[i]!=null ? v-sigArr[i] : null);
  return { line, signal:sigArr, hist };
}
function trueRange(h,l,c){ return h.map((_,i)=> i===0 ? h[i]-l[i] : Math.max(h[i]-l[i], Math.abs(h[i]-c[i-1]), Math.abs(l[i]-c[i-1]))); }
function atr(h,l,c,p=14){ return rma(trueRange(h,l,c), p); }
function adx(h,l,c,p=14){
  const pdm=[0], ndm=[0];
  for (let i=1;i<h.length;i++){
    const u = h[i]-h[i-1], d = l[i-1]-l[i];
    pdm.push(u>d && u>0 ? u : 0); ndm.push(d>u && d>0 ? d : 0);
  }
  const tr = rma(trueRange(h,l,c),p), sp = rma(pdm,p), sn = rma(ndm,p);
  const dx = h.map((_,i)=>{
    if (tr[i]==null || tr[i]===0) return null;
    const pdi = 100*sp[i]/tr[i], ndi = 100*sn[i]/tr[i];
    return pdi+ndi===0 ? 0 : 100*Math.abs(pdi-ndi)/(pdi+ndi);
  });
  return rma(dx,p);
}
function supertrend(h,l,c,p=10,m=3){
  const a = atr(h,l,c,p); const dir = new Array(c.length).fill(null);
  let up=null, dn=null, d=1;
  for (let i=0;i<c.length;i++){
    if (a[i]==null) continue;
    const mid = (h[i]+l[i])/2;
    let bu = mid - m*a[i], bd = mid + m*a[i];
    if (up!=null && c[i-1] > up) bu = Math.max(bu, up);
    if (dn!=null && c[i-1] < dn) bd = Math.min(bd, dn);
    if (up!=null){ if (d===-1 && c[i] > bd) d = 1; else if (d===1 && c[i] < bu) d = -1; }
    up = bu; dn = bd; dir[i] = d;
  }
  return dir;
}

function computeIndicators(k){
  const o=k.map(x=>x.o), h=k.map(x=>x.h), l=k.map(x=>x.l), c=k.map(x=>x.c);
  return {
    c, h, l,
    e9:ema(c,9), e21:ema(c,21), e50:ema(c,50), e200:ema(c,200),
    rsi:rsi(c,14), macd:macd(c), atr:atr(h,l,c,14), adx:adx(h,l,c,14), st:supertrend(h,l,c,10,3)
  };
}

function scoreAt(I, i){
  const sgn = (a,b)=> a==null||b==null ? 0 : (a>b?1:a<b?-1:0);
  const r = I.rsi[i];
  const checks = [
    { name:'Price vs EMA 200', v:sgn(I.c[i], I.e200[i]) },
    { name:'EMA 50 vs EMA 200', v:sgn(I.e50[i], I.e200[i]) },
    { name:'EMA 9 vs EMA 21',  v:sgn(I.e9[i], I.e21[i]) },
    { name:'MACD histogram',   v:I.macd.hist[i]==null?0:Math.sign(I.macd.hist[i]) },
    { name:'RSI 14 momentum',  v:r==null?0: r>55?1 : r<45?-1 : 0 },
    { name:'SuperTrend (10,3)',v:I.st[i]||0 },
  ];
  const score = checks.reduce((s,x)=>s+x.v,0);
  const adxV = I.adx[i];
  let dir = score>=3 ? 'BUY' : score<=-3 ? 'SELL' : 'WAIT';
  let reason = '';
  if (dir==='BUY'  && r>75){ dir='WAIT'; reason='Bullish but RSI is overbought — wait for a pullback.'; }
  if (dir==='SELL' && r<25){ dir='WAIT'; reason='Bearish but RSI is oversold — wait for a bounce.'; }
  let conf = Math.abs(score)/6*100;
  if (adxV!=null && adxV<20) conf *= 0.75;
  const strong = (dir!=='WAIT') && Math.abs(score)>=5 && adxV>=25;
  return { score, dir, conf:Math.round(conf), strong, checks, rsi:r, adx:adxV, reason };
}

/* ---------- Market structure: pivots, S/R zones, Fibonacci, trendlines ---------- */
function pivots(h, l, L=5, R=5){
  const highs=[], lows=[];
  for (let i=L; i<h.length-R; i++){
    let isH=true, isL=true;
    for (let j=i-L; j<=i+R; j++){
      if (j===i) continue;
      if (j<i ? h[j]>=h[i] : h[j]>h[i]) isH=false;
      if (j<i ? l[j]<=l[i] : l[j]<l[i]) isL=false;
      if (!isH && !isL) break;
    }
    if (isH) highs.push({ i, p:h[i] });
    if (isL) lows.push({ i, p:l[i] });
  }
  return { highs, lows, R };
}
// Only pivots that were already confirmed at bar i (no look-ahead)
function knownPivots(P, i, lookback){ const f = p => p.i+P.R<=i && p.i>=i-lookback; return { highs:P.highs.filter(f), lows:P.lows.filter(f) }; }

function srZones(P, i, price, a, lookback=300){
  const kp = knownPivots(P, i, lookback);
  const pts = [...kp.highs, ...kp.lows].map(p=>p.p).sort((x,y)=>x-y);
  const tol = 0.6*a, zones=[];
  for (const p of pts){
    const z = zones[zones.length-1];
    if (z && p - z.hi <= tol && p - z.lo <= 2*tol){ z.hi=p; z.n++; z.sum+=p; }
    else zones.push({ lo:p, hi:p, n:1, sum:p });
  }
  zones.forEach(z=>{ z.mid = z.sum/z.n; });
  const pick = (list, cmp) => { const strong = list.filter(z=>z.n>=2); return (strong.length ? strong : list).sort(cmp).slice(0,2); };
  return {
    above: pick(zones.filter(z=>z.lo>price), (x,y)=>x.lo-y.lo),
    below: pick(zones.filter(z=>z.hi<price), (x,y)=>y.hi-x.hi),
  };
}

function autoFib(k, i, look=150){
  let hi=-Infinity, lo=Infinity, hiI=i, loI=i;
  for (let j=Math.max(0,i-look+1); j<=i; j++){
    if (k[j].h>hi){ hi=k[j].h; hiI=j; }
    if (k[j].l<lo){ lo=k[j].l; loI=j; }
  }
  const up = loI < hiI, rng = hi-lo;
  const ret = [0.236,0.382,0.5,0.618,0.786].map(r=>({ r, p: up ? hi-r*rng : lo+r*rng }));
  const ext = [1.272,1.618].map(r=>({ r, p: up ? lo+r*rng : hi-r*rng }));
  return { up, hi, lo, startI:Math.min(hiI,loI), ret, ext };
}

function trendlines(k, P, i, a){
  const kp = knownPivots(P, i, 250);
  const find = (pts, rising) => {
    pts = pts.slice(-6);
    for (let b=pts.length-1; b>=1; b--) for (let x=b-1; x>=0; x--){
      const A=pts[x], B=pts[b];
      if (rising ? B.p<=A.p : B.p>=A.p) continue;
      if (B.i-A.i < 5) continue;
      const slope = (B.p-A.p)/(B.i-A.i);
      let ok = true;
      for (let j=A.i+1; j<=i; j++){
        const v = A.p + slope*(j-A.i);
        if (rising ? k[j].c < v-0.2*a : k[j].c > v+0.2*a){ ok=false; break; }
      }
      if (ok) return { a:A.i, pa:A.p, b:B.i, pb:B.p, slope, at:j=>A.p+slope*(j-A.i) };
    }
    return null;
  };
  return { up:find(kp.lows,true), down:find(kp.highs,false) };
}

/* ---------- Smart entry / stop loss / take profit ---------- */
function tradeLevels(k, I, P, i, dir){
  const entry = k[i].c, a = I.atr[i], s = dir==='BUY' ? 1 : -1;
  const z = srZones(P, i, entry, a), fib = autoFib(k, i);
  const look = k.slice(Math.max(0,i-9), i+1);
  // Stop loss: beyond 10-bar swing, at least 1.5 ATR ...
  let sl = s===1 ? Math.min(Math.min(...look.map(x=>x.l)) - 0.25*a, entry-1.5*a)
                 : Math.max(Math.max(...look.map(x=>x.h)) + 0.25*a, entry+1.5*a);
  let slNote = 'Beyond recent swing';
  // ... moved behind the nearest support/resistance zone when it is in range
  const guard = s===1 ? z.below[0] : z.above[0];
  if (guard){
    const cand = s===1 ? guard.lo-0.25*a : guard.hi+0.25*a;
    const d = Math.abs(entry-cand);
    if (d>=1.2*a && d<=3*a && s*(sl-cand)>0){ sl=cand; slNote = s===1 ? 'Below support zone' : 'Above resistance zone'; }
  }
  sl = s===1 ? Math.max(sl, entry-3*a) : Math.min(sl, entry+3*a);   // ... at most 3 ATR
  const risk = Math.abs(entry-sl);
  // Take profit: nearest structure (S/R zone, Fibonacci) at least 1R away, else R multiples
  const opp = s===1 ? z.above : z.below;
  const cands = [];
  opp.forEach(zz=>cands.push({ p: s===1 ? zz.lo-0.1*a : zz.hi+0.1*a, src:(s===1?'Resistance':'Support')+' ×'+zz.n }));
  [...fib.ret, ...fib.ext].forEach(f=>cands.push({ p:f.p, src:'Fib '+f.r }));
  [1.5,2.5,3.5].forEach(m=>cands.push({ p:entry+s*m*risk, src:m+'R' }));
  const valid = cands.filter(t=> s*(t.p-entry) >= risk*0.999).sort((x,y)=> s*(x.p-y.p));
  const tp = [];
  for (const t of valid){ if (tp.length===3) break; if (!tp.length || s*(t.p-tp[tp.length-1].p) >= 0.5*risk) tp.push(t); }
  while (tp.length<3){ const last = tp.length ? s*(tp[tp.length-1].p-entry)/risk : 0; const m = Math.floor(last)+1; tp.push({ p:entry+s*m*risk, src:m+'R' }); }
  tp.forEach(t=>{ t.rr = Math.abs(t.p-entry)/risk; });
  // Warn if an opposing zone sits closer than 1R
  const blk = opp.find(zz=>{ const edge = s===1 ? zz.lo : zz.hi; const d = s*(edge-entry); return d>0 && d<0.6*risk && zz.n>=2; });
  return { entry, sl, risk, tp, slNote, blkPrice: blk ? blk.mid : null };
}

/* ---------- Backtest ---------- */
function backtest(k, opts={}){
  const mode = opts.mode || 'TP2', fee = (opts.feePct ?? 0.05)/100;
  const I = computeIndicators(k), P = pivots(I.h, I.l);
  const trades = []; let prev='WAIT', pos=null;
  const start = 210;
  if (k.length < start+30) return { error:'Not enough history for this timeframe.' };
  const close = (j, r, why) => { pos.exitT=k[j].t; pos.r = r - pos.feeR; pos.why=why; trades.push(pos); pos=null; };
  for (let j=start; j<k.length; j++){
    if (pos){
      const b = k[j], s = pos.s;
      const slHit = s===1 ? b.l<=pos.sl : b.h>=pos.sl;
      if (mode==='SCALE'){
        if (slHit){ pos.acc += pos.left * s*(pos.sl-pos.entry)/pos.risk; pos.left=0; }
        else while (pos.next<3 && (s===1 ? b.h>=pos.tp[pos.next].p : b.l<=pos.tp[pos.next].p)){
          pos.acc += (1/3) * pos.tp[pos.next].rr; pos.left -= 1/3; pos.next++;
          if (pos.next===1) pos.sl = pos.entry;            // move stop to break-even after TP1
        }
        if (pos.left <= 1e-9) close(j, pos.acc, pos.next===3 ? 'TP3' : pos.next>0 ? 'TP'+pos.next+'+BE' : 'SL');
      } else {
        const t = pos.tp[{TP1:0,TP2:1,TP3:2}[mode]];
        if (slHit) close(j, -1, 'SL');                    // conservative: SL first if both hit in one candle
        else if (s===1 ? b.h>=t.p : b.l<=t.p) close(j, t.rr, mode);
      }
    }
    const d = scoreAt(I,j).dir;
    if (!pos && d!==prev && d!=='WAIT'){
      const lv = tradeLevels(k, I, P, j, d);
      pos = { dir:d, s:d==='BUY'?1:-1, t:k[j].t, entry:lv.entry, sl:lv.sl, risk:lv.risk, tp:lv.tp,
              feeR: 2*fee*lv.entry/lv.risk, acc:0, left:1, next:0 };
    }
    prev = d;
  }
  const n = trades.length, wins = trades.filter(t=>t.r>0).length;
  let cum=0, peak=0, dd=0, streak=0, maxStreak=0, eq=1, gp=0, gl=0;
  const curve = [{ t:k[start].t, v:0 }];
  trades.forEach(t=>{
    cum += t.r; peak = Math.max(peak,cum); dd = Math.max(dd, peak-cum);
    streak = t.r<=0 ? streak+1 : 0; maxStreak = Math.max(maxStreak, streak);
    eq *= 1 + 0.01*t.r; if (t.r>0) gp+=t.r; else gl-=t.r;
    curve.push({ t:t.exitT, v:cum });
  });
  return { n, wins, winRate: n ? wins/n*100 : 0, totalR:cum, avgR: n ? cum/n : 0, pf: gl ? gp/gl : (gp?Infinity:0),
           maxDD:dd, maxStreak, ret1pct:(eq-1)*100, trades, curve, open:pos, from:k[start].t, to:k[k.length-1].t };
}

/* ---------- Fair Value Gaps (3-candle imbalance) ----------
   Bullish FVG: low of candle 3 is above high of candle 1  → gap = [high1, low3]
   Bearish FVG: high of candle 3 is below low of candle 1  → gap = [high3, low1]
   A gap shrinks as price trades into it and is removed once fully filled. */
function findFVGs(k, I, lookback=300, minAtr=0.15){
  const out = [], start = Math.max(2, k.length-lookback);
  for (let i=start; i<k.length; i++){
    const a = I.atr[i] || I.atr[k.length-1]; if (!a) continue;
    if (k[i].l > k[i-2].h && k[i].l - k[i-2].h >= minAtr*a)
      out.push({ bull:true,  t:k[i-2].t, i, top:k[i].l,   bot:k[i-2].h, size0:k[i].l-k[i-2].h });
    if (k[i].h < k[i-2].l && k[i-2].l - k[i].h >= minAtr*a)
      out.push({ bull:false, t:k[i-2].t, i, top:k[i-2].l, bot:k[i].h,   size0:k[i-2].l-k[i].h });
  }
  const open = [];
  for (const g of out){
    let alive = true;
    for (let j=g.i+1; j<k.length; j++){
      if (g.bull){ if (k[j].l <= g.bot){ alive=false; break; } if (k[j].l < g.top) g.top = k[j].l; }
      else       { if (k[j].h >= g.top){ alive=false; break; } if (k[j].h > g.bot) g.bot = k[j].h; }
    }
    if (alive) open.push(g);
  }
  return open.slice(-10);   // 10 most recent unfilled gaps
}

/* ---------- Auto trend channel (regression channel) ----------
   1) Find where the current trend leg started: the highest high (down-trend) or lowest low (up-trend)
      of the last `look` candles, picked by the direction of the overall slope.
   2) Fit a least-squares line through the closes from that point to now.
   3) Upper / lower lines are parallel to it, placed so ~97% of highs / lows are inside
      (single spike wicks may poke out, like a hand-drawn channel). */
function trendChannel(k, look=150, minBars=20){
  const n = k.length; if (n < minBars+5) return null;
  const s0 = Math.max(0, n-look);
  const fit = (a, b) => {                       // linear regression of close on index, a..b inclusive
    let sx=0, sy=0, sxx=0, sxy=0, m=b-a+1;
    for (let i=a;i<=b;i++){ const x=i-a, y=k[i].c; sx+=x; sy+=y; sxx+=x*x; sxy+=x*y; }
    const slope = (m*sxy - sx*sy) / (m*sxx - sx*sx || 1), icpt = (sy - slope*sx)/m;
    return { slope, icpt };
  };
  const overall = fit(s0, n-1);
  let i0 = s0;
  if (overall.slope < 0){ let hi=-Infinity; for (let i=s0;i<n-minBars;i++) if (k[i].h>hi){ hi=k[i].h; i0=i; } }
  else                  { let lo= Infinity; for (let i=s0;i<n-minBars;i++) if (k[i].l<lo){ lo=k[i].l; i0=i; } }
  const { slope, icpt } = fit(i0, n-1);
  const line = i => icpt + slope*(i-i0);
  const up = [], dn = []; let ssr=0, sst=0, mean=0;
  for (let i=i0;i<n;i++){ up.push(k[i].h-line(i)); dn.push(k[i].l-line(i)); mean+=k[i].c; }
  mean /= (n-i0);
  for (let i=i0;i<n;i++){ ssr += (k[i].c-line(i))**2; sst += (k[i].c-mean)**2; }
  up.sort((a,b)=>a-b); dn.sort((a,b)=>a-b);
  const q = (arr,p)=> arr[Math.min(arr.length-1, Math.max(0, Math.round(p*(arr.length-1))))];
  const offUp = q(up, 0.97), offDn = q(dn, 0.03);
  const last = n-1, mid = line(last), top = mid+offUp, bot = mid+offDn;
  return { i0, slope, icpt, offUp, offDn, r2: sst ? 1-ssr/sst : 0,
           dir: slope>0 ? 'Up' : 'Down', pos: (k[last].c-bot)/((top-bot)||1),     // 0 = lower line, 1 = upper line
           at: (i, off=0) => icpt + slope*(i-i0) + off };
}

function buildSignal(k){
  // k = closed candles only
  const I = computeIndicators(k), P = pivots(I.h, I.l);
  const i = k.length-1;
  const s = scoreAt(I,i);
  const entry = k[i].c, a = I.atr[i];
  const zones = srZones(P, i, entry, a), fib = autoFib(k, i), tl = trendlines(k, P, i, a);
  const fvg = findFVGs(k, I);
  const channel = trendChannel(k);
  const lv = s.dir!=='WAIT' ? tradeLevels(k, I, P, i, s.dir) : null;
  const look20 = k.slice(-20);
  const resistance = zones.above[0] ? zones.above[0].mid : Math.max(...look20.map(x=>x.h));
  const support    = zones.below[0] ? zones.below[0].mid : Math.min(...look20.map(x=>x.l));
  const markers = []; let prev = 'WAIT';
  for (let j=210; j<k.length; j++){
    const d = scoreAt(I,j).dir;
    if (d!==prev && d!=='WAIT') markers.push({ t:k[j].t, dir:d });
    prev = d;
  }
  return { ...s, entry, atr:a, lv, sl:lv?lv.sl:null, tp:lv?lv.tp.map(t=>t.p):[], risk:lv?lv.risk:null,
           support, resistance, zones, fib, tl, fvg, channel, markers, I, closed:k };
}
/*ENGINE-END*/

/* Allow unit tests in Node.js */
if (typeof module !== 'undefined') module.exports = { ema, rma, rsi, macd, atr, adx, supertrend, computeIndicators, scoreAt,
  pivots, srZones, autoFib, trendlines, tradeLevels, backtest, findFVGs, trendChannel, buildSignal };
