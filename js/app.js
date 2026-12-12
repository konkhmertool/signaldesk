/* SignalDesk — data, charts and page logic */
/* ============================== CONFIG ============================== */
const ASSETS = [
  // Gold: Binance XAUUSDT gold perpetual (tracks spot XAU/USD 24/7); PAXG token only as a backup
  { id:'XAU', short:'XAUUSD', name:'Gold',     pair:'XAU/USD', tv:'OANDA:XAUUSD',     data:'XAUUSDT', sources:[{s:'XAUUSDT',m:'f'},{s:'PAXGUSDT',m:'s'}] },
  { id:'BTC', short:'BTC', name:'Bitcoin',  pair:'BTC/USDT', tv:'BINANCE:BTCUSDT', data:'BTCUSDT' },
  { id:'ETH', short:'ETH', name:'Ethereum', pair:'ETH/USDT', tv:'BINANCE:ETHUSDT', data:'ETHUSDT' },
  { id:'SOL', short:'SOL', name:'Solana',   pair:'SOL/USDT', tv:'BINANCE:SOLUSDT', data:'SOLUSDT' },
  { id:'BNB', short:'BNB', name:'BNB',      pair:'BNB/USDT', tv:'BINANCE:BNBUSDT', data:'BNBUSDT' },
  { id:'XRP', short:'XRP', name:'XRP',      pair:'XRP/USDT', tv:'BINANCE:XRPUSDT', data:'XRPUSDT' },
];
// tv = TradingView chart interval, ta = TradingView rating interval (nearest available), bn = Binance candles
// 45m is not offered by Binance, so it is built from 3 × 15m candles (agg:3), aligned to 00:00 UTC like TradingView.
const TF_SEC = { '1m':60,'3m':180,'5m':300,'15m':900,'30m':1800,'45m':2700,'1H':3600,'4H':14400,'1D':86400 };
const TFS = [
  { id:'1m',  tv:'1',   ta:'1m',  bn:'1m'  },
  { id:'3m',  tv:'3',   ta:'5m',  bn:'3m'  },
  { id:'5m',  tv:'5',   ta:'5m',  bn:'5m'  },
  { id:'15m', tv:'15',  ta:'15m', bn:'15m' },
  { id:'30m', tv:'30',  ta:'30m', bn:'30m' },
  { id:'45m', tv:'45',  ta:'1h',  bn:'15m', agg:3, pages:3 },
  { id:'1H',  tv:'60',  ta:'1h',  bn:'1h'  },
  { id:'4H',  tv:'240', ta:'4h',  bn:'4h'  },
  { id:'1D',  tv:'D',   ta:'1D',  bn:'1d'  },
];
const API_HOSTS = ['https://data-api.binance.vision','https://api.binance.com','https://api1.binance.com'];
const FUT_HOSTS = ['https://fapi.binance.com'];
const WS_SPOT = 'wss://data-stream.binance.vision/ws/', WS_FUT = 'wss://fstream.binance.com/market/ws/';
const REFRESH_MS = 30000;



/* =========================== DATA LAYER ============================ */
let hostIdx = 0;
async function fetchKlines(symbol, interval, limit=1000, endTime, market='s'){
  const hosts = market==='f' ? FUT_HOSTS : API_HOSTS, path = market==='f' ? '/fapi/v1/klines' : '/api/v3/klines';
  for (let n=0; n<hosts.length; n++){
    const idx = market==='f' ? n : (hostIdx+n) % hosts.length, host = hosts[idx];
    try{
      const r = await fetch(`${host}${path}?symbol=${symbol}&interval=${interval}&limit=${limit}${endTime?'&endTime='+endTime:''}`);
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      if (!Array.isArray(j) || !j.length) throw new Error('empty');
      if (market!=='f') hostIdx = idx;
      return j.map(x=>({ t:Math.floor(x[0]/1000), o:+x[1], h:+x[2], l:+x[3], c:+x[4], v:+x[5], closeTime:x[6] }));
    }catch(e){ /* try next host */ }
  }
  throw new Error('Market data unavailable');
}
// Fetch several pages of history (newest first), then merge
async function fetchHistory(symbol, interval, pages=1, market='s'){
  let out = await fetchKlines(symbol, interval, 1000, null, market);
  for (let p=1; p<pages && out.length; p++){
    let older; try{ older = await fetchKlines(symbol, interval, 1000, out[0].t*1000-1, market); }catch(e){ break; }
    if (!older.length) break;
    out = older.concat(out);
  }
  return out;
}
// Combine n base candles into one (e.g. 3 × 15m = 45m), buckets aligned to 00:00 UTC
function aggregate(k, n, baseSec){
  const size = n*baseSec, map = new Map();
  for (const x of k){
    const b = Math.floor(x.t/size)*size;
    const g = map.get(b);
    if (!g) map.set(b, { t:b, o:x.o, h:x.h, l:x.l, c:x.c, v:x.v, closeTime:(b+size)*1000-1 });
    else { g.h=Math.max(g.h,x.h); g.l=Math.min(g.l,x.l); g.c=x.c; g.v+=x.v; }
  }
  const out = [...map.values()];
  // drop a first bucket that is missing its earlier candles
  if (out.length && k[0].t !== out[0].t) out.shift();
  return out;
}
const cache = {};
async function getSignal(asset, tf){
  const key = asset.data+tf.id;
  if (cache[key] && Date.now()-cache[key].at < 20000) return cache[key].val;
  let all = null, src = null;
  for (const so of (asset.sources || [{ s:asset.data, m:'s' }])){
    try{ all = await fetchHistory(so.s, tf.bn, tf.pages||1, so.m); src = so; break; }catch(e){ /* try backup source */ }
  }
  if (!all) throw new Error('Market data unavailable');
  if (tf.agg) all = aggregate(all, tf.agg, all.length>1 ? all[1].t-all[0].t : 900);
  const last = all[all.length-1];
  const closed = last.closeTime > Date.now() ? all.slice(0,-1) : all;
  const sig = buildSignal(closed);
  sig.live = last.c;
  sig.prevClose = all.length>1 ? all[all.length-2].c : last.c;
  sig.candles = all;
  sig.src = src;
  const val = sig; cache[key] = { at:Date.now(), val }; return val;
}

/* ============================== UI ================================ */
const $ = s => document.querySelector(s);
const state = { asset:ASSETS[0], tf:TFS[2], view:'lw', lastDir:{} };
try{ const s = JSON.parse(localStorage.getItem('sd_state')||'{}');
  if (s.a) state.asset = ASSETS.find(x=>x.id===s.a)||state.asset;
  if (s.t) state.tf = TFS.find(x=>x.id===s.t)||state.tf; }catch(e){}
function save(){ try{ localStorage.setItem('sd_state', JSON.stringify({a:state.asset.id,t:state.tf.id})); }catch(e){} }

function fmt(p){
  if (p==null || isNaN(p)) return '—';
  const d = p>=1000?2 : p>=10?3 : p>=1?4 : 6;
  return p.toLocaleString('en-US',{minimumFractionDigits:d, maximumFractionDigits:d});
}
function pct(a,b){ return ((a-b)/b*100); }

function renderButtons(){
  $('#assetBtns').innerHTML = ASSETS.map(a=>`<button class="btn ${a===state.asset?'active':''}" data-a="${a.id}" title="${a.name}">${a.pair}</button>`).join('');
  $('#tfBtns').innerHTML = TFS.map(t=>`<button class="btn ${t===state.tf?'active':''}" data-t="${t.id}">${t.id}</button>`).join('');
}
$('#assetBtns').addEventListener('click', e=>{ const b=e.target.closest('[data-a]'); if(!b) return; state.asset = ASSETS.find(x=>x.id===b.dataset.a); onChange(); });
$('#tfBtns').addEventListener('click', e=>{ const b=e.target.closest('[data-t]'); if(!b) return; state.tf = TFS.find(x=>x.id===b.dataset.t); onChange(); });
document.querySelectorAll('.tab').forEach(t=> t.addEventListener('click', ()=>{
  document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active', x===t));
  state.view = t.dataset.view;
  $('#lwChart').style.display = state.view==='lw'?'block':'none';
  $('#legend').style.display  = state.view==='lw'?'flex':'none';
  $('#tvChart').style.display = state.view==='tv'?'block':'none';
  if (state.view==='tv') renderTVChart();
}));

/* ---- TradingView widgets ---- */
function tvEmbed(el, file, cfg){
  el.innerHTML = '<div class="tradingview-widget-container__widget" style="height:100%;width:100%"></div>';
  const s = document.createElement('script');
  s.type='text/javascript'; s.async=true;
  s.src = 'https://s3.tradingview.com/external-embedding/' + file;
  s.innerHTML = JSON.stringify(cfg);
  el.appendChild(s);
}
let tvChartKey = '';
function renderTVChart(){
  const key = state.asset.tv + state.tf.tv; if (key===tvChartKey) return; tvChartKey = key;
  tvEmbed($('#tvChart'), 'embed-widget-advanced-chart.js', {
    autosize:true, symbol:state.asset.tv, interval:state.tf.tv, timezone:'Asia/Bangkok',
    theme:'dark', style:'1', locale:'en', allow_symbol_change:true, hide_side_toolbar:false,
    withdateranges:true, details:false, calendar:false,
    studies:['STD;RSI','STD;MACD'], backgroundColor:'rgba(14,19,28,1)', gridColor:'rgba(29,38,53,0.6)',
    support_host:'https://www.tradingview.com'
  });
}
function renderTA(){
  const near = { '3m':'5m', '45m':'1H' }[state.tf.id];
  $('#taNote').textContent = near ? `${state.tf.id} not available here — showing ${near}` : '';
  tvEmbed($('#tvTA'), 'embed-widget-technical-analysis.js', {
    interval:state.tf.ta, width:'100%', height:'100%', isTransparent:true, symbol:state.asset.tv,
    showIntervalTabs:true, displayMode:'single', locale:'en', colorTheme:'dark'
  });
}

/* ---- Shaded boxes on the chart (used for FVGs) — Lightweight Charts plugin ---- */
class BoxPrimitive {
  constructor(){
    this.boxes = []; this._req = null;
    this._view = { zOrder:()=> 'bottom', renderer:()=>({ draw:(target)=> this._draw(target) }) };
  }
  attached(p){ this._chart = p.chart; this._series = p.series; this._req = p.requestUpdate; }
  detached(){ this._req = null; }
  updateAllViews(){}
  paneViews(){ return [this._view]; }
  set(b){ this.boxes = b; if (this._req) this._req(); }
  _draw(target){
    if (!this._chart || !this.boxes.length) return;
    target.useBitmapCoordinateSpace(sc=>{
      const ctx = sc.context, hr = sc.horizontalPixelRatio, vr = sc.verticalPixelRatio, W = sc.bitmapSize.width;
      const ts = this._chart.timeScale();
      for (const b of this.boxes){
        const y1 = this._series.priceToCoordinate(b.top), y2 = this._series.priceToCoordinate(b.bot);
        if (y1==null || y2==null) continue;
        let x1 = ts.timeToCoordinate(b.t); if (x1==null) x1 = 0;
        const X = Math.round(x1*hr), Y = Math.round(Math.min(y1,y2)*vr), H = Math.max(1, Math.round(Math.abs(y2-y1)*vr));
        if (X >= W) continue;
        ctx.fillStyle = b.fill;  ctx.fillRect(X, Y, W-X, H);
        ctx.strokeStyle = b.line; ctx.lineWidth = Math.max(1, hr); ctx.strokeRect(X+0.5, Y+0.5, W-X-1, H-1);
        if (H > 13*vr){ ctx.fillStyle = b.text; ctx.font = `600 ${10*vr}px Inter, sans-serif`; ctx.fillText(b.label, Math.max(X,0)+5*hr, Y+11*vr); }
      }
    });
  }
}
const fvgBoxes = new BoxPrimitive();

/* ---- Touch zoom for the price scale (phones & tablets) ----
   • Drag up / down on the price column on the right → zoom the price in / out (like TradingView mobile)
   • + / − buttons zoom the price, ⟲ resets.  Pinch on the chart still zooms time.
   Works by scaling the chart's automatic price range, so the live price keeps updating normally. */
function attachPriceZoom(chart, series, host){
  const z = { scale:1, shift:0 };
  const apply = ()=>{ try{ chart.priceScale('right').applyOptions({ autoScale:true }); }catch(e){} };
  series.applyOptions({ autoscaleInfoProvider: base=>{
    const r = base(); if (!r || !r.priceRange) return r;
    const a = r.priceRange.minValue, b = r.priceRange.maxValue, span = (b-a) || Math.abs(a)*0.01 || 1;
    const mid = (a+b)/2 + z.shift*span, half = span/2*z.scale;
    return { ...r, priceRange:{ minValue:mid-half, maxValue:mid+half } };
  }});
  const zoom = f => { z.scale = Math.min(20, Math.max(0.05, z.scale*f)); apply(); };
  const reset = () => { z.scale = 1; z.shift = 0; apply(); };

  // zoom buttons (shown on every device; small and out of the way)
  const box = document.createElement('div'); box.className = 'zoom-btns';
  box.innerHTML = '<button title="Zoom price in">+</button><button title="Zoom price out">−</button><button title="Reset price zoom">⟲</button>';
  const [bIn, bOut, bReset] = box.querySelectorAll('button');
  bIn.onclick = ()=>zoom(0.8); bOut.onclick = ()=>zoom(1.25); bReset.onclick = reset;
  host.appendChild(box);

  // touch strip over the price column — only on touch screens, so mouse dragging on desktop is untouched
  if (window.matchMedia && matchMedia('(pointer: coarse)').matches){
    const strip = document.createElement('div'); strip.className = 'price-touch';
    host.appendChild(strip);
    const fit = ()=>{ try{ strip.style.width = chart.priceScale('right').width()+'px'; strip.style.bottom = chart.timeScale().height()+'px'; }catch(e){} };
    fit(); setInterval(fit, 1000);
    let y0 = null, s0 = 1, lastTap = 0;
    strip.addEventListener('touchstart', e=>{
      if (e.touches.length!==1) return;
      const now = Date.now(); if (now-lastTap < 300){ reset(); lastTap = 0; e.preventDefault(); return; }   // double-tap = reset
      lastTap = now; y0 = e.touches[0].clientY; s0 = z.scale; e.preventDefault();
    }, { passive:false });
    strip.addEventListener('touchmove', e=>{
      if (y0==null || e.touches.length!==1) return;
      const dy = e.touches[0].clientY - y0;                       // drag down = zoom out, drag up = zoom in
      z.scale = Math.min(20, Math.max(0.05, s0*Math.exp(dy*0.006))); apply(); e.preventDefault();
    }, { passive:false });
    strip.addEventListener('touchend', ()=>{ y0 = null; });
  }
  return { reset, zoom };
}

/* ---- Trend channel drawing: soft shaded band between two parallel lines, extended into the future ---- */
class ChannelPrimitive {
  constructor(){ this.c = null; this._req = null;
    this._view = { zOrder:()=>'bottom', renderer:()=>({ draw:t=>this._draw(t) }) }; }
  attached(p){ this._chart=p.chart; this._series=p.series; this._req=p.requestUpdate; }
  detached(){ this._req=null; }
  updateAllViews(){}
  paneViews(){ return [this._view]; }
  set(c){ this.c = c; if (this._req) this._req(); }
  _draw(target){
    const c = this.c; if (!c || !this._chart) return;
    const ts = this._chart.timeScale(), S = this._series;
    target.useBitmapCoordinateSpace(sc=>{
      const ctx = sc.context, hr = sc.horizontalPixelRatio, vr = sc.verticalPixelRatio;
      const iEnd = c.last + c.ext;
      const xa = ts.logicalToCoordinate(c.i0), xb = ts.logicalToCoordinate(iEnd);
      if (xa==null || xb==null) return;
      const P = (i, off) => { const y = S.priceToCoordinate(c.at(i, off)); return y==null ? null : y*vr; };
      const ua = P(c.i0,c.offUp), ub = P(iEnd,c.offUp), da = P(c.i0,c.offDn), db = P(iEnd,c.offDn), ma = P(c.i0,0), mb = P(iEnd,0);
      if ([ua,ub,da,db].some(v=>v==null)) return;
      const X1 = xa*hr, X2 = xb*hr;
      const tint = c.dir==='Up' ? '22,199,132' : '234,57,67';
      // shaded band
      ctx.fillStyle = `rgba(${tint},.07)`;
      ctx.beginPath(); ctx.moveTo(X1,ua); ctx.lineTo(X2,ub); ctx.lineTo(X2,db); ctx.lineTo(X1,da); ctx.closePath(); ctx.fill();
      // upper / lower lines
      ctx.strokeStyle = 'rgba(205,214,228,.65)'; ctx.lineWidth = Math.max(1, 1.2*hr);
      ctx.beginPath(); ctx.moveTo(X1,ua); ctx.lineTo(X2,ub); ctx.moveTo(X1,da); ctx.lineTo(X2,db); ctx.stroke();
      // start edge + dashed middle line
      ctx.strokeStyle = 'rgba(205,214,228,.35)'; ctx.beginPath(); ctx.moveTo(X1,ua); ctx.lineTo(X1,da); ctx.stroke();
      if (ma!=null && mb!=null){ ctx.setLineDash([6*hr,5*hr]); ctx.strokeStyle = `rgba(${tint},.45)`;
        ctx.beginPath(); ctx.moveTo(X1,ma); ctx.lineTo(X2,mb); ctx.stroke(); ctx.setLineDash([]); }
      // label at the start of the channel
      ctx.font = `600 ${10.5*vr}px Inter, sans-serif`; ctx.fillStyle = 'rgba(205,214,228,.8)';
      const ly = c.dir==='Up' ? da + 14*vr : ua - 6*vr;
      ctx.fillText(`${c.dir} channel`, X1 + 4*hr, ly);
    });
  }
}
const channelLW = new ChannelPrimitive();
function channelData(sig){ return sig && sig.channel ? { ...sig.channel, last: sig.closed.length-1, ext: 40 } : null; }
function channelTxt(sig){
  const c = sig.channel; if (!c) return '—';
  const p = Math.round(c.pos*100), where = p>=80 ? 'near top' : p<=20 ? 'near bottom' : p>100 ? 'above' : p<0 ? 'below' : 'middle';
  return `${c.dir} · ${where} (${p}%)`;
}

/* ---- Lightweight signal chart ---- */
let lw=null, candleS, e50S, e200S, priceLines=[];
const tzShift = -new Date().getTimezoneOffset()*60;
function initLW(){
  if (!window.LightweightCharts){ $('#lwChart').innerHTML='<div class="err">Chart library failed to load. Use the TradingView Pro tab.</div>'; return; }
  lw = LightweightCharts.createChart($('#lwChart'), {
    autoSize:true,
    layout:{ background:{type:'solid',color:'transparent'}, textColor:'#8693a6', fontFamily:'Inter' },
    grid:{ vertLines:{color:'rgba(29,38,53,.5)'}, horzLines:{color:'rgba(29,38,53,.5)'} },
    rightPriceScale:{ borderColor:'#1d2635' },
    timeScale:{ borderColor:'#1d2635', timeVisible:true, secondsVisible:false },
    crosshair:{ mode:0 },
    handleScroll:{ vertTouchDrag:false },          // swiping up/down scrolls the page, not the price scale
  });
  $('#lwChart').addEventListener('dblclick', ()=>resetView());   // double-click = reset view
  candleS = lw.addCandlestickSeries({ upColor:'#16c784', downColor:'#ea3943', borderVisible:false, wickUpColor:'#16c784', wickDownColor:'#ea3943' });
  if (candleS.attachPrimitive){ candleS.attachPrimitive(fvgBoxes); candleS.attachPrimitive(channelLW); }
  lwZoom = attachPriceZoom(lw, candleS, $('#lwChart'));
  e50S  = lw.addLineSeries({ color:'#f5c451', lineWidth:1, priceLineVisible:false, lastValueVisible:false, crosshairMarkerVisible:false });
  e200S = lw.addLineSeries({ color:'#b07cff', lineWidth:1, priceLineVisible:false, lastValueVisible:false, crosshairMarkerVisible:false });
}
let lwKey='', drawSeries=[], lwZoom=null;
const draw = { fib:true, sr:true, tl:true, fvg:true, ch:true };
try{ Object.assign(draw, JSON.parse(localStorage.getItem('sd_draw')||'{}')); }catch(e){}
$('#resetBtn').addEventListener('click', ()=>resetView());
document.querySelectorAll('#drawChips .chip[data-d]').forEach(c=>{
  c.classList.toggle('on', !!draw[c.dataset.d]);
  c.addEventListener('click', ()=>{
    draw[c.dataset.d] = !draw[c.dataset.d]; c.classList.toggle('on', draw[c.dataset.d]);
    try{ localStorage.setItem('sd_draw', JSON.stringify(draw)); }catch(e){}
    if (lastSig) renderLW(lastSig);
  });
});
function renderLW(sig){
  if (!lw) return;
  const k = sig.candles, I = sig.I, T = x => x + tzShift;
  const seen = new Set();
  candleS.setData(k.filter(x=>!seen.has(x.t) && seen.add(x.t)).map(x=>({ time:T(x.t), open:x.o, high:x.h, low:x.l, close:x.c })));
  const line = arr => arr.map((v,i)=> v==null?null:{ time:T(k[i].t), value:v }).filter(Boolean);
  e50S.setData(line(I.e50)); e200S.setData(line(I.e200));
  candleS.setMarkers(sig.markers.map(m=>({
    time:T(m.t), position:m.dir==='BUY'?'belowBar':'aboveBar',
    color:m.dir==='BUY'?'#16c784':'#ea3943', shape:m.dir==='BUY'?'arrowUp':'arrowDown', text:m.dir
  })));
  // clear old drawings
  priceLines.forEach(p=>candleS.removePriceLine(p)); priceLines=[];
  drawSeries.forEach(s=>lw.removeSeries(s)); drawSeries=[];
  const add = (price,color,title,style=2,width=1)=> priceLines.push(candleS.createPriceLine({ price, color, lineWidth:width, lineStyle:style, axisLabelVisible:true, title }));
  const seg = (pts,color,title,style=0,width=1)=>{
    if (pts.length<2 || pts[0].time>=pts[1].time) return;
    const s = lw.addLineSeries({ color, lineWidth:width, lineStyle:style, priceLineVisible:false, lastValueVisible:!!title, title:title||'', crosshairMarkerVisible:false, autoscaleInfoProvider:()=>null });
    s.setData(pts); drawSeries.push(s);
  };
  const lastI = k.length-1, lastT = T(k[lastI].t);
  try{
  // Fibonacci (from swing start to now)
  if (draw.fib && sig.fib){
    const f = sig.fib, t0 = T(sig.closed[f.startI].t);
    seg([{time:t0,value:f.up?f.hi:f.lo},{time:lastT,value:f.up?f.hi:f.lo}],'rgba(245,196,81,.35)','Fib 0',2);
    seg([{time:t0,value:f.up?f.lo:f.hi},{time:lastT,value:f.up?f.lo:f.hi}],'rgba(245,196,81,.35)','Fib 1',2);
    f.ret.forEach(r=>seg([{time:t0,value:r.p},{time:lastT,value:r.p}], r.r===0.618?'rgba(245,196,81,.9)':'rgba(245,196,81,.5)', 'Fib '+r.r, 2, r.r===0.618?2:1));
    f.ext.forEach(r=>seg([{time:t0,value:r.p},{time:lastT,value:r.p}],'rgba(245,196,81,.35)','Ext '+r.r,1));
  }
  // Support / resistance zones
  if (draw.sr && sig.zones){
    sig.zones.above.forEach(z=>add(z.mid,'#ff9f43','R ×'+z.n,1,z.n>=3?2:1));
    sig.zones.below.forEach(z=>add(z.mid,'#2ec4d6','S ×'+z.n,1,z.n>=3?2:1));
  }
  // Trendlines (extended to the latest candle)
  if (draw.tl && sig.tl){
    const c = sig.closed;
    if (sig.tl.up)   seg([{time:T(c[sig.tl.up.a].t),value:sig.tl.up.pa},{time:lastT,value:sig.tl.up.at(lastI)}],'#16c784','Uptrend',0,2);
    if (sig.tl.down) seg([{time:T(c[sig.tl.down.a].t),value:sig.tl.down.pa},{time:lastT,value:sig.tl.down.at(lastI)}],'#ea3943','Downtrend',0,2);
  }
  }catch(e){ console.warn('Drawing skipped:', e); }
  // Trend channel
  channelLW.set(draw.ch ? channelData(sig) : null);
  // Fair Value Gaps (shaded from the gap's first candle to the right edge)
  fvgBoxes.set(draw.fvg && sig.fvg ? sig.fvg.map(g=>({
    t:T(g.t), top:g.top, bot:g.bot, label:(g.bull?'Bull':'Bear')+' FVG',
    fill: g.bull ? 'rgba(22,199,132,.13)' : 'rgba(234,57,67,.13)',
    line: g.bull ? 'rgba(22,199,132,.45)' : 'rgba(234,57,67,.45)',
    text: g.bull ? 'rgba(22,199,132,.9)'  : 'rgba(234,57,67,.9)'
  })) : []);
  // Trade levels
  if (sig.dir!=='WAIT'){
    add(sig.entry,'#4c8dff','ENTRY',0,2); add(sig.sl,'#ea3943','SL',2,2);
    sig.tp.forEach((p,i)=>add(p,'#16c784','TP'+(i+1),2,2));
  }
  const key = state.asset.id+state.tf.id;
  if (key!==lwKey){ resetView(k.length); lwKey=key; }
  requestAnimationFrame(()=>keepInView(k[k.length-1].c));
}
function keepInView(price){
  if (!lw || !candleS || price==null) return;
  const y = candleS.priceToCoordinate(price), h = $('#lwChart').clientHeight;
  if (y==null || y < 0 || y > h) lw.priceScale('right').applyOptions({ autoScale:true });
}
function resetView(n){
  if (!lw) return;
  n = n || (lastSig ? lastSig.candles.length : 150);
  lw.priceScale('right').applyOptions({ autoScale:true });          // undo any manual price-axis drag/zoom
  if (lwZoom) lwZoom.reset();
  lw.timeScale().setVisibleLogicalRange({ from:n-150, to:n+5 });
}

/* ---- Signal panel ---- */
function renderSignal(sig){
  const a = state.asset, tf = state.tf;
  const lc = sig.candles[sig.candles.length-1];
  const chg = pct(lc.c, lc.o);
  const cls = sig.dir==='BUY'?'b-buy':sig.dir==='SELL'?'b-sell':'b-wait';
  const label = sig.dir==='WAIT' ? 'NO TRADE' : (sig.strong?'STRONG ':'') + sig.dir;
  const barColor = sig.dir==='BUY'?'var(--buy)':sig.dir==='SELL'?'var(--sell)':'var(--wait)';
  const dist = p => { const d = pct(p, sig.entry); return (d>=0?'+':'')+d.toFixed(2)+'%'; };
  let levels = '';
  if (sig.lv){
    const lv = sig.lv;
    levels = `
    <div class="levels">
      <div class="lv entry"><span class="k"><b>${sig.dir==='BUY'?'Buy':'Sell'}</b> entry</span><span><span class="v">${fmt(lv.entry)}</span></span></div>
      <div class="lv sl"><span class="k">Stop loss <small>${lv.slNote}</small></span><span><span class="v">${fmt(lv.sl)}</span><span class="d">${dist(lv.sl)}</span></span></div>
      ${lv.tp.map((t,i)=>`<div class="lv tp"><span class="k">TP${i+1} <small>${t.src} · R:R 1:${t.rr.toFixed(1)}</small></span><span><span class="v">${fmt(t.p)}</span><span class="d">${dist(t.p)}</span></span></div>`).join('')}
    </div>
    ${lv.blkPrice!=null ? `<div class="warn">${sig.dir==='BUY'?'Resistance':'Support'} at ${fmt(lv.blkPrice)} sits very close to entry (under 0.6R) — price may stall there. Safer to wait for a clean break of that level.</div>` : ''}
    <p class="note">Entry = last closed ${tf.id} candle. Suggested: close ⅓ at each TP and move stop to entry after TP1. Live price ${fmt(sig.live)} (${dist(sig.live)} from entry).</p>`;
  } else {
    levels = `
    <div class="levels">
      <div class="lv"><span class="k">Next resistance</span><span class="v">${fmt(sig.resistance)}</span></div>
      <div class="lv"><span class="k">Next support</span><span class="v">${fmt(sig.support)}</span></div>
    </div>
    <div class="warn">${sig.reason || 'Indicators disagree — no clear edge on this timeframe. Wait for a BUY or SELL, or check a higher timeframe.'}</div>`;
  }
  const gold = a.id!=='XAU' ? '' : sig.src && sig.src.s==='XAUUSDT'
    ? `<p class="note">Gold data: Binance XAUUSDT gold contract (tracks spot XAU/USD). Your broker may differ by its spread — usually under $1–2.</p>`
    : `<div class="warn">Binance gold contract unavailable in your region — using PAXG token instead, which can be $10–30 away from spot XAU/USD. Adjust levels to your broker's price.</div>`;
  const adxTxt = sig.adx==null ? '' : sig.adx<20 ? ' · Ranging market' : sig.adx>=25 ? ' · Strong trend' : '';
  $('#sigBox').innerHTML = `
    <div class="sig-top">
      <div>
        <div class="asset-name">${a.name} · ${a.pair} · ${tf.id}</div>
        <div class="price" id="livePrice">${fmt(sig.live)}</div>
        <div class="cd">⏱ Candle closes in <b id="cdown">${countdownText()}</b></div>
        <div class="chg" id="liveChg" style="color:${chg>=0?'var(--buy)':'var(--sell)'}">${chg>=0?'▲':'▼'} ${Math.abs(chg).toFixed(2)}% <span style="color:var(--muted)">this candle</span></div>
      </div>
      <div class="badge ${cls}">${label}<small>Score ${sig.score>0?'+':''}${sig.score}/6</small></div>
    </div>
    <div class="meter"><div style="width:${sig.conf}%;background:${barColor}"></div></div>
    <div class="meter-l"><span>${sig.dir==='WAIT'?'Trend bias '+(sig.score>0?'bullish':sig.score<0?'bearish':'neutral'):'Confidence '+sig.conf+'%'}${adxTxt}</span><span>ATR ${fmt(sig.atr)}</span></div>
    ${levels}${gold}`;
  const pill = v => v>0?'<span class="pill p-bull">Bullish</span>':v<0?'<span class="pill p-bear">Bearish</span>':'<span class="pill p-neu">Neutral</span>';
  const lastI = sig.closed.length-1;
  const tlTxt = sig.tl.up && sig.tl.down ? 'Both (triangle)' : sig.tl.up ? 'Uptrend line holding' : sig.tl.down ? 'Downtrend line holding' : 'None';
  const tlV = sig.tl.up && !sig.tl.down ? 1 : sig.tl.down && !sig.tl.up ? -1 : 0;
  const f = sig.fib;
  const fibPos = f.hi>f.lo ? (f.up ? (f.hi-sig.entry)/(f.hi-f.lo) : (sig.entry-f.lo)/(f.hi-f.lo)) : 0;
  $('#checks').innerHTML = sig.checks.map(c=>`<li><span class="t">${c.name}</span>${pill(c.v)}</li>`).join('') +
    `<li><span class="t">RSI 14</span><span class="mono">${sig.rsi==null?'—':sig.rsi.toFixed(1)}</span></li>
     <li><span class="t">ADX 14 (trend strength)</span><span class="mono">${sig.adx==null?'—':sig.adx.toFixed(1)}</span></li>
     <li><span class="t">Trendline</span><span class="pill ${tlV>0?'p-bull':tlV<0?'p-bear':'p-neu'}">${tlTxt}</span></li>
     <li><span class="t">Fib swing ${f.up?'up':'down'} · retraced</span><span class="mono">${(fibPos*100).toFixed(0)}%</span></li>
     <li><span class="t">Trend channel</span><span class="mono">${channelTxt(sig)}</span></li>
     <li><span class="t">Bull FVG below (support)</span><span class="mono">${fvgTxt(sig, true)}</span></li>
     <li><span class="t">Bear FVG above (resistance)</span><span class="mono">${fvgTxt(sig, false)}</span></li>
     <li><span class="t">Nearest resistance</span><span class="mono">${fmt(sig.resistance)}</span></li>
     <li><span class="t">Nearest support</span><span class="mono">${fmt(sig.support)}</span></li>`;
  $('#chartTitle').textContent = `${a.name} (${a.pair}) · ${tf.id}`;
  calc(sig);
  alertCheck(sig);
}

function fvgTxt(sig, bull){
  const p = sig.live ?? sig.entry;
  const g = (sig.fvg||[]).filter(x=> bull ? x.bull && x.top < p : !x.bull && x.bot > p)
                         .sort((a,b)=> bull ? b.top-a.top : a.bot-b.bot)[0];
  return g ? fmt(g.bot)+' – '+fmt(g.top) : '—';
}

/* ---- Position size ---- */
let lastSig=null;
function calc(sig){
  sig = sig || lastSig; lastSig = sig; if (!sig) return;
  const bal = +$('#bal').value||0, rp = +$('#risk').value||0;
  const money = bal*rp/100;
  $('#rMoney').textContent = '$'+money.toFixed(2);
  if (!sig.lv){ ['#rSize','#rValue','#rProfit'].forEach(s=>$(s).textContent='—'); return; }
  const units = money / sig.lv.risk;
  $('#rSize').textContent = units>=1 ? units.toFixed(3) : units.toPrecision(3);
  $('#rValue').textContent = '$'+(units*sig.lv.entry).toLocaleString('en-US',{maximumFractionDigits:2});
  $('#rProfit').textContent = '$'+(money*sig.lv.tp[1].rr).toFixed(2);
}
$('#bal').addEventListener('input', ()=>calc()); $('#risk').addEventListener('input', ()=>calc());

/* ---- Backtest ---- */
let btChart=null, btSeries=null, btKey='';
function initBT(){
  if (!window.LightweightCharts) return;
  btChart = LightweightCharts.createChart($('#btChart'), {
    autoSize:true, layout:{ background:{type:'solid',color:'transparent'}, textColor:'#8693a6', fontFamily:'Inter' },
    grid:{ vertLines:{visible:false}, horzLines:{color:'rgba(29,38,53,.6)'} },
    rightPriceScale:{ borderColor:'#1d2635' }, timeScale:{ borderColor:'#1d2635' }, handleScroll:false, handleScale:false,
  });
  btSeries = btChart.addBaselineSeries({ baseValue:{type:'price',price:0}, topLineColor:'#16c784', bottomLineColor:'#ea3943',
    topFillColor1:'rgba(22,199,132,.25)', topFillColor2:'rgba(22,199,132,.02)', bottomFillColor1:'rgba(234,57,67,.02)', bottomFillColor2:'rgba(234,57,67,.25)',
    lineWidth:2, priceFormat:{ type:'custom', formatter:v=>(v>=0?'+':'')+v.toFixed(1)+'R' } });
}
function runBacktest(sig){
  sig = sig || lastSig; if (!sig) return;
  const mode = $('#btMode').value, fee = +$('#btFee').value||0;
  const r = backtest(sig.closed, { mode, feePct:fee });
  const d = t => new Date(t*1000).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'2-digit'});
  $('#btTitle').textContent = `· ${state.asset.pair} ${state.tf.id}`;
  if (r.error){ $('#btStats').innerHTML = `<div class="stat" style="grid-column:1/-1"><span>${r.error}</span></div>`; $('#btTrades').innerHTML=''; if (btSeries) btSeries.setData([]); $('#btNote').textContent=''; return; }
  const cls = v => v>0?'pos':v<0?'neg':'';
  const tile = (k,v,c='') => `<div class="stat"><span>${k}</span><b class="${c}">${v}</b></div>`;
  $('#btStats').innerHTML =
    tile('Trades', r.n) + tile('Win rate', r.winRate.toFixed(1)+'%', r.n?'':'') +
    tile('Total profit', (r.totalR>=0?'+':'')+r.totalR.toFixed(1)+'R', cls(r.totalR)) +
    tile('Return @ 1% risk', (r.ret1pct>=0?'+':'')+r.ret1pct.toFixed(1)+'%', cls(r.ret1pct)) +
    tile('Avg per trade', (r.avgR>=0?'+':'')+r.avgR.toFixed(2)+'R', cls(r.avgR)) +
    tile('Profit factor', isFinite(r.pf)?r.pf.toFixed(2):'∞', r.pf>=1?'pos':'neg') +
    tile('Max drawdown', '-'+r.maxDD.toFixed(1)+'R', 'neg') +
    tile('Worst losing streak', r.maxStreak);
  if (btSeries){
    const m = new Map(); r.curve.forEach(p=>m.set(p.t+tzShift, p.v));
    btSeries.setData([...m].sort((a,b)=>a[0]-b[0]).map(([time,value])=>({time,value})));
    btChart.timeScale().fitContent();
  }
  $('#btTrades').innerHTML = r.trades.slice(-40).reverse().map(t=>
    `<tr><td>${d(t.t)}</td><td><span class="pill ${t.dir==='BUY'?'p-bull':'p-bear'}">${t.dir}</span></td><td>${t.why}</td><td class="mono ${cls(t.r)}">${t.r>=0?'+':''}${t.r.toFixed(2)}R</td></tr>`).join('')
    || '<tr><td colspan="4" style="color:var(--muted)">No trades in this period.</td></tr>';
  $('#btNote').textContent = `Tested ${d(r.from)} → ${d(r.to)} (${sig.closed.length} candles)${r.open?' · 1 trade still open (not counted)':''}. Fees ${fee}% per side included. Past results do not guarantee future results — more trades = more reliable stats (aim for 30+).`;
}
['#btMode','#btFee'].forEach(s=>$(s).addEventListener('change', ()=>runBacktest()));
$('#btRun').addEventListener('click', ()=>runBacktest());

/* ---- Multi-timeframe ---- */
async function renderMTF(){
  const a = state.asset;
  $('#mtfAsset').textContent = a.pair;
  $('#mtf').innerHTML = TFS.map(t=>`<tr id="mtf-${t.id}"><td><b>${t.id}</b></td><td colspan="3"><span class="spin"></span></td></tr>`).join('');
  await Promise.all(TFS.map(async t=>{
    try{
      const s = await getSignal(a,t); if (a!==state.asset) return;
      const p = s.dir==='BUY'?'p-bull':s.dir==='SELL'?'p-bear':'p-neu';
      $('#mtf-'+t.id).innerHTML = `<td><b>${t.id}</b></td><td><span class="pill ${p}">${s.strong?'STRONG ':''}${s.dir}</span></td><td class="mono">${s.score>0?'+':''}${s.score}/6</td><td class="mono">${s.rsi==null?'—':s.rsi.toFixed(0)}</td>`;
    }catch(e){ $('#mtf-'+t.id).innerHTML = `<td><b>${t.id}</b></td><td colspan="3" style="color:var(--muted)">unavailable</td>`; }
  }));
}

/* ---- Alerts ---- */
$('#alertToggle').addEventListener('change', async e=>{
  if (e.target.checked && 'Notification' in window && Notification.permission!=='granted'){
    const p = await Notification.requestPermission(); if (p!=='granted') e.target.checked=false;
  }
});
function beep(){ try{ const c=new (window.AudioContext||window.webkitAudioContext)(); const o=c.createOscillator(); o.frequency.value=880; o.connect(c.destination); o.start(); setTimeout(()=>{o.stop();c.close();},180);}catch(e){} }
function alertCheck(sig){
  const key = state.asset.id+state.tf.id, prev = state.lastDir[key];
  state.lastDir[key] = sig.dir;
  if (!$('#alertToggle').checked || prev===undefined || prev===sig.dir || sig.dir==='WAIT') return;
  const msg = `${sig.dir} ${state.asset.pair} ${state.tf.id} @ ${fmt(sig.entry)} | SL ${fmt(sig.sl)} | TP ${fmt(sig.tp[1])}`;
  beep();
  if ('Notification' in window && Notification.permission==='granted') new Notification('SignalDesk', { body:msg });
}

/* ---- Live price stream (Binance WebSocket) ----
   Two streams on one connection:
   • @aggTrade — every trade, real-time  → moves the price and the last candle instantly
   • @kline    — official candle data (spot pushes every ~2 s) → keeps OHLC exact and detects candle close */
let ws=null, wsKey='', wsRetry=0, closeTimer=null, lastWsAt=0, liveMode='';
function connectLive(sig){
  if (!('WebSocket' in window) || !sig || !sig.src) return;
  const a = state.asset, tf = state.tf, src = sig.src, key = a.id+tf.id+src.s;
  if (key===wsKey && ws && ws.readyState<=1) return;
  if (ws){ ws.onclose = null; try{ ws.close(); }catch(e){} }
  wsKey = key;
  const sym = src.s.toLowerCase();
  const base = src.m==='f' ? 'wss://fstream.binance.com/market/stream?streams=' : 'wss://data-stream.binance.vision/stream?streams=';
  ws = new WebSocket(`${base}${sym}@kline_${tf.bn}/${sym}@aggTrade`);
  ws.onopen = ()=>{ wsRetry = 0; $('#liveDot').style.background='var(--buy)'; };
  ws.onmessage = e=>{
    try{
      const m = JSON.parse(e.data), d = m.data || m;
      lastWsAt = Date.now();
      if (d.e==='aggTrade') onTrade(+d.p, d.T, a, tf);
      else if (d.e==='kline') onTick(d.k, a, tf, 'stream');
    }catch(err){}
  };
  ws.onclose = ()=>{
    if (wsKey!==key) return;
    $('#liveDot').style.background='#f1b24a';
    setTimeout(()=>{ if (wsKey===key){ wsKey=''; connectLive(lastSig); } }, Math.min(30000, 2000*2**wsRetry++));
  };
}
function scheduleRecalc(){ clearTimeout(closeTimer); closeTimer = setTimeout(()=>{ busy=false; refresh(); }, 1500); }

// One trade → update the forming candle (or open a new one when the time is up)
function onTrade(price, tMs, a, tf){
  if (!isFinite(price) || a!==state.asset || tf!==state.tf || !lastSig) return;
  const C = lastSig.candles, last = C[C.length-1], p = TF_SEC[tf.id], ts = Math.floor(tMs/1000);
  let bar;
  if (ts < last.t) return;
  if (ts < last.t + p){ bar = last; bar.c = price; if (price>bar.h) bar.h=price; if (price<bar.l) bar.l=price; }
  else {
    const t = Math.floor(ts/p)*p;
    bar = { t, o:price, h:price, l:price, c:price, v:0, closeTime:(t+p)*1000-1 };
    C.push(bar); scheduleRecalc();                       // previous candle closed → new signal
  }
  lastTradeAt = Date.now();
  paint(bar, 'stream');
}

// Official candle update (exact OHLC). Also used by the polling backup.
function onTick(k, a, tf, mode){
  if (!k || a!==state.asset || tf!==state.tf || !lastSig) return;
  const C = lastSig.candles, last = C[C.length-1];
  const sub = { t:Math.floor(k.t/1000), o:+k.o, h:+k.h, l:+k.l, c:+k.c, v:+k.v, closeTime:k.T };
  let bar;
  if (tf.agg){                                   // 45m built from the 15m stream
    const size = tf.agg*900, b = Math.floor(sub.t/size)*size;
    if (last.t===b){ last.h=Math.max(last.h,sub.h); last.l=Math.min(last.l,sub.l); bar=last; }
    else if (b>last.t){ bar={ t:b, o:sub.o, h:sub.h, l:sub.l, c:sub.c, v:sub.v, closeTime:(b+size)*1000-1 }; C.push(bar); scheduleRecalc(); }
    else return;
  } else {
    if (last.t===sub.t){ last.o=sub.o; last.h=Math.max(last.h,sub.h); last.l=Math.min(last.l,sub.l); last.v=sub.v; last.closeTime=sub.closeTime; bar=last; }
    else if (sub.t>last.t){ C.push(sub); bar=sub; scheduleRecalc(); }
    else return;
  }
  // close price: trades are fresher than the 2-second candle push, so only use k.c when no trades are flowing
  if (mode!=='stream' || Date.now()-lastTradeAt > 3000) bar.c = sub.c;
  if (k.x && (!tf.agg || sub.closeTime >= bar.closeTime)) scheduleRecalc();
  paint(bar, mode);
}

// Draw at most once per screen frame (trades can arrive many times per second)
let lastTradeAt = 0, pending = null, prevShown = null;
function paint(bar, mode){
  liveMode = mode;
  if (pending){ pending = bar; return; }
  pending = bar;
  requestAnimationFrame(()=>{
    const b = pending; pending = null;
    lastSig.live = b.c;
    if (candleS) try{ candleS.update({ time:b.t+tzShift, open:b.o, high:b.h, low:b.l, close:b.c }); keepInView(b.c); }catch(e){}
    if (typeof paintAlgo==='function') paintAlgo(b);
    const el = $('#livePrice');
    if (el){
      el.textContent = fmt(b.c);
      if (prevShown!=null && b.c!==prevShown){
        el.style.color = b.c>prevShown ? 'var(--buy)' : 'var(--sell)';
        clearTimeout(el._t); el._t = setTimeout(()=>{ el.style.color=''; }, 400);
      }
      prevShown = b.c;
      const chg = pct(b.c, b.o);
      $('#liveChg').style.color = chg>=0 ? 'var(--buy)' : 'var(--sell)';
      $('#liveChg').innerHTML = `${chg>=0?'▲':'▼'} ${Math.abs(chg).toFixed(2)}% <span style="color:var(--muted)">this candle</span>`;
    }
    $('#liveDot').style.background = 'var(--buy)';
    $('#updated').textContent = (liveMode==='stream' ? 'Live' : 'Live (2s)') + ' · ' + new Date().toLocaleTimeString();
  });
}

/* Backup: if the stream is silent for 6 s (blocked network, Wi-Fi switch…), poll the latest candle every 2 s */
let polling = false;
async function pollLatest(){
  if (polling || !lastSig || !lastSig.src || Date.now()-lastWsAt < 6000) return;
  polling = true;
  const a = state.asset, tf = state.tf, src = lastSig.src;
  try{
    const ks = await fetchKlines(src.s, tf.bn, 2, null, src.m);
    ks.forEach(x=> onTick({ t:x.t*1000, T:x.closeTime, o:x.o, h:x.h, l:x.l, c:x.c, v:x.v, x:false }, a, tf, 'poll'));
  }catch(e){ /* keep trying */ }
  polling = false;
}
setInterval(pollLatest, 2000);

/* Candle countdown — like TradingView's timer under the price */
function countdownText(){
  const p = TF_SEC[state.tf.id], now = Date.now()/1000;
  let left = Math.max(0, Math.ceil((Math.floor(now/p)+1)*p - now));
  const h = Math.floor(left/3600), m = Math.floor(left%3600/60), sec = left%60, z = n=>String(n).padStart(2,'0');
  return (h ? h+':'+z(m) : z(m)) + ':' + z(sec);
}
function tickCountdown(){
  const t = countdownText();
  const el = $('#cdown'); if (el) el.textContent = t;
  if (candleS) try{ candleS.applyOptions({ title:t }); }catch(e){}
}
setInterval(tickCountdown, 1000);

/* ---- Main loop ---- */
let busy=false;
async function refresh(){
  if (busy) return; busy=true;
  const a = state.asset, tf = state.tf;
  try{
    delete cache[a.data+tf.id];
    const sig = await getSignal(a, tf);
    if (a!==state.asset || tf!==state.tf) return;
    renderSignal(sig); renderLW(sig);
    if (typeof renderAlgo==='function') renderAlgo(sig);
    const k = a.id+tf.id; if (k!==btKey){ btKey=k; runBacktest(sig); }
    connectLive(sig);
    $('#updated').textContent = 'Updated ' + new Date().toLocaleTimeString();
    $('#liveDot').style.background = 'var(--buy)';
  }catch(e){
    $('#sigBox').innerHTML = `<div class="err">Could not load market data. Check your connection — refreshing automatically.</div>`;
    $('#updated').textContent = 'Data offline'; $('#liveDot').style.background = 'var(--sell)';
  }finally{ busy=false; }
}
function onChange(){
  save(); renderButtons(); prevShown = null; lastTradeAt = 0;
  if (typeof algoReset==='function') algoReset();
  $('#sigBox').innerHTML = '<div class="err"><span class="spin"></span> Loading…</div>';
  busy=false; refresh(); renderMTF(); renderTA();
  if (state.view==='tv') renderTVChart(); else tvChartKey='';
}

initLW(); initBT(); onChange();
setInterval(refresh, REFRESH_MS);
setInterval(renderMTF, 5*60000);
