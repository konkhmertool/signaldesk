/* SignalDesk — Algo Trade Chart
   Draws every trade of the selected strategy as a position box:
   red = risk (entry → stop loss), green = reward (entry → target), from entry candle to exit candle.
   ▲/▼ tag at entry, ✕ at exit with the result in R, dashed entry→exit path, BOS / CHoCH structure labels,
   and Entry / SL / TP1-3 tags for the trade that is still open.
   Needs js/engine.js, js/algo.js and js/app.js (uses $, fmt, pct, tzShift, lastSig, state). */

/* ---------- settings (remembered in this browser) ---------- */
const aOpts = { strategy:'SMC', sens:5, exit:'TP2', trend:true, be:true, structure:true, channel:true };
try{ Object.assign(aOpts, JSON.parse(localStorage.getItem('sd_algo')||'{}')); }catch(e){}
function saveAOpts(){ try{ localStorage.setItem('sd_algo', JSON.stringify(aOpts)); }catch(e){} }

/* ---------- drawing plugin ---------- */
class TradePrimitive {
  constructor(){
    this.d = { trades:[], open:null, breaks:[] }; this._req = null;
    this._bottom = { zOrder:()=>'bottom', renderer:()=>({ draw:t=>this._draw(t,false) }) };
    this._top    = { zOrder:()=>'top',    renderer:()=>({ draw:t=>this._draw(t,true)  }) };
  }
  attached(p){ this._chart=p.chart; this._series=p.series; this._req=p.requestUpdate; }
  detached(){ this._req=null; }
  updateAllViews(){}
  paneViews(){ return [this._bottom, this._top]; }
  set(d){ this.d = d; if (this._req) this._req(); }

  _draw(target, top){
    if (!this._chart) return;
    const ts = this._chart.timeScale(), S = this._series;
    target.useBitmapCoordinateSpace(sc=>{
      const ctx = sc.context, hr = sc.horizontalPixelRatio, vr = sc.verticalPixelRatio, W = sc.bitmapSize.width;
      const X = t => { const x = ts.timeToCoordinate(t); return x==null ? null : x*hr; };
      const Y = p => { const y = S.priceToCoordinate(p); return y==null ? null : y*vr; };
      const all = this.d.open ? [...this.d.trades, this.d.open] : this.d.trades;

      if (!top){
        /* position boxes */
        for (const tr of all){
          const x1 = X(tr.T1); let x2 = tr.open ? W : X(tr.T2);
          if (x1==null || x2==null) continue;
          if (tr.open) x2 = Math.max(x2, x1 + 60*hr);
          if (x2 < 0 || x1 > W) continue;
          const yE = Y(tr.entry), yS = Y(tr.sl0), yT = Y(tr.tgt);
          if (yE==null || yS==null || yT==null) continue;
          const w = Math.max(x2-x1, 3*hr);
          ctx.fillStyle = tr.open ? 'rgba(214,72,78,.45)' : 'rgba(214,72,78,.32)';
          ctx.fillRect(x1, Math.min(yE,yS), w, Math.abs(yS-yE));
          ctx.fillStyle = tr.open ? 'rgba(70,170,140,.42)' : 'rgba(70,170,140,.30)';
          ctx.fillRect(x1, Math.min(yE,yT), w, Math.abs(yT-yE));
          ctx.strokeStyle = 'rgba(230,235,242,.55)'; ctx.lineWidth = Math.max(1,hr);
          ctx.beginPath(); ctx.moveTo(x1, yE); ctx.lineTo(x1+w, yE); ctx.stroke();       // entry line
          if (tr.open && tr.be){                                                         // stop moved to entry
            ctx.setLineDash([4*hr,3*hr]); ctx.strokeStyle='rgba(241,178,74,.9)';
            ctx.beginPath(); ctx.moveTo(x1, yE); ctx.lineTo(x1+w, yE); ctx.stroke(); ctx.setLineDash([]);
          }
        }
        /* structure: BOS / CHoCH */
        if (this.d.showStructure){
          ctx.font = `600 ${10*vr}px Inter, sans-serif`; ctx.textAlign = 'center';
          for (const b of this.d.breaks){
            const x1 = X(b.T0), x2 = X(b.T1), y = Y(b.p);
            if (x1==null || x2==null || y==null || x2 < 0 || x1 > W) continue;
            const col = b.bull ? 'rgba(22,199,132,.85)' : 'rgba(234,57,67,.85)';
            ctx.strokeStyle = col; ctx.lineWidth = Math.max(1,hr); ctx.setLineDash([3*hr,3*hr]);
            ctx.beginPath(); ctx.moveTo(x1,y); ctx.lineTo(x2,y); ctx.stroke(); ctx.setLineDash([]);
            ctx.fillStyle = col; ctx.fillText(b.type, (x1+x2)/2, b.bull ? y-4*vr : y+12*vr);
          }
          ctx.textAlign = 'start';
        }
        return;
      }

      /* top layer: paths, exit ✕, results, entry tags */
      for (const tr of all){
        const x1 = X(tr.T1); if (x1==null) continue;
        const yE = Y(tr.entry), yS = Y(tr.sl0); if (yE==null || yS==null) continue;
        if (!tr.open){
          const x2 = X(tr.T2), yX = Y(tr.exitP);
          if (x2!=null && yX!=null && !(x2 < 0 || x1 > W)){
            ctx.strokeStyle = 'rgba(230,235,242,.55)'; ctx.lineWidth = Math.max(1,hr); ctx.setLineDash([5*hr,4*hr]);
            ctx.beginPath(); ctx.moveTo(x1,yE); ctx.lineTo(x2,yX); ctx.stroke(); ctx.setLineDash([]);
            const win = tr.r > 0, col = tr.why==='BE' ? '#f1b24a' : win ? '#5df58a' : '#ff5c66';
            const s = 4*hr; ctx.strokeStyle = col; ctx.lineWidth = 2.2*hr;
            ctx.beginPath(); ctx.moveTo(x2-s,yX-s); ctx.lineTo(x2+s,yX+s); ctx.moveTo(x2+s,yX-s); ctx.lineTo(x2-s,yX+s); ctx.stroke();
            ctx.font = `700 ${10*vr}px "JetBrains Mono", monospace`; ctx.fillStyle = col;
            ctx.fillText((tr.r>=0?'+':'')+tr.r.toFixed(1)+'R', x2+7*hr, yX+(tr.s===1 ? -6 : 14)*vr);
          }
        }
        if (x1 < -20*hr || x1 > W) continue;
        /* entry tag: red ▼ above a sell, green ▲ below a buy (like the reference) */
        const sell = tr.s===-1, bw = 22*hr, bh = 20*vr, gap = 6*vr;
        const yTag = sell ? Math.min(yS,yE) - gap - bh : Math.max(yS,yE) + gap;
        const bx = x1 - bw/2;
        ctx.fillStyle = sell ? '#ef5350' : '#26c281';
        roundRect(ctx, bx, yTag, bw, bh, 4*hr); ctx.fill();
        ctx.beginPath();                                           // little pointer towards the box
        if (sell){ ctx.moveTo(x1-5*hr, yTag+bh); ctx.lineTo(x1+5*hr, yTag+bh); ctx.lineTo(x1, yTag+bh+5*vr); }
        else     { ctx.moveTo(x1-5*hr, yTag);    ctx.lineTo(x1+5*hr, yTag);    ctx.lineTo(x1, yTag-5*vr); }
        ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath();                    // ▲ / ▼ glyph
        const cx = x1, cy = yTag + bh/2, g = 5*hr;
        if (sell){ ctx.moveTo(cx-g, cy-g*0.6); ctx.lineTo(cx+g, cy-g*0.6); ctx.lineTo(cx, cy+g*0.8); }
        else     { ctx.moveTo(cx-g, cy+g*0.6); ctx.lineTo(cx+g, cy+g*0.6); ctx.lineTo(cx, cy-g*0.8); }
        ctx.fill();
      }
    });
  }
}
function roundRect(ctx, x, y, w, h, r){
  ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath();
}

/* ---------- chart ---------- */
let aZoom=null, aChart=null, aCandles=null, aEma=null, aLines=[], aKey='', aRunKey='', lastAlgo=null, lastAlgoOpen='';
const tradePrim = new TradePrimitive();
const channelAlgo = new ChannelPrimitive();

function initAlgoChart(){
  if (!window.LightweightCharts){ $('#algoChart').innerHTML='<div class="err">Chart library failed to load.</div>'; return; }
  aChart = LightweightCharts.createChart($('#algoChart'), {
    autoSize:true,
    layout:{ background:{type:'solid',color:'transparent'}, textColor:'#8693a6', fontFamily:'Inter' },
    grid:{ vertLines:{color:'rgba(29,38,53,.35)'}, horzLines:{color:'rgba(29,38,53,.35)'} },
    rightPriceScale:{ borderColor:'#1d2635', scaleMargins:{ top:0.12, bottom:0.12 } },
    timeScale:{ borderColor:'#1d2635', timeVisible:true, secondsVisible:false, rightOffset:12 },
    crosshair:{ mode:0 },
    handleScroll:{ vertTouchDrag:false },
  });
  aCandles = aChart.addCandlestickSeries({ upColor:'#5df58a', downColor:'#ff5c66', borderVisible:false, wickUpColor:'#5df58a', wickDownColor:'#ff5c66' });
  aEma = aChart.addLineSeries({ color:'rgba(176,124,255,.6)', lineWidth:1, priceLineVisible:false, lastValueVisible:false, crosshairMarkerVisible:false });
  if (aCandles.attachPrimitive){ aCandles.attachPrimitive(channelAlgo); aCandles.attachPrimitive(tradePrim); }
  $('#algoChart').addEventListener('dblclick', ()=>algoResetView());
  aZoom = attachPriceZoom(aChart, aCandles, $('#algoChart'));
  // candle countdown tag, shown on the price scale right under the live price (like TradingView)
  const tag = document.createElement('div'); tag.id = 'aCountdown'; tag.className = 'cd-tag';
  $('#algoChart').parentElement.appendChild(tag);
}

/* keep the countdown glued under the live price label */
function placeAlgoCountdown(){
  const el = $('#aCountdown');
  if (!el || !aChart || !lastSig || !lastSig.candles.length) return;
  const b = lastSig.candles[lastSig.candles.length-1];
  const y = aCandles.priceToCoordinate(b.c);
  let w = 0; try{ w = aChart.priceScale('right').width(); }catch(e){}
  const h = $('#algoChart').clientHeight;
  if (y==null || !w || y < 0 || y > h - 30){ el.style.display = 'none'; return; }
  el.style.display = 'block';
  el.style.top = Math.round(y + 10) + 'px';          // price label is ~20px tall, centred on the price
  el.style.width = w + 'px';
  el.style.background = b.c >= b.o ? '#5df58a' : '#ff5c66';
  el.textContent = countdownText();
}
setInterval(placeAlgoCountdown, 250);
function algoResetView(){
  if (!aChart || !lastSig) return;
  const n = lastSig.candles.length;
  aChart.priceScale('right').applyOptions({ autoScale:true });
  if (aZoom) aZoom.reset();
  aChart.timeScale().setVisibleLogicalRange({ from:n-120, to:n+12 });
}
function algoReset(){ aKey=''; aRunKey=''; }

/* run the strategy (only when the candles or the settings changed) */
function renderAlgo(sig){
  if (!sig) return;
  const k = sig.closed;
  const fee = +($('#btFee') ? $('#btFee').value : 0.05) || 0;
  const runKey = [state.asset.id, state.tf.id, k.length, k[k.length-1].t, JSON.stringify(aOpts), fee].join('|');
  if (runKey !== aRunKey){ lastAlgo = runAlgo(k, { ...aOpts, feePct:fee }); aRunKey = runKey; }
  const A = lastAlgo, T = t => t + tzShift;

  if (aChart){
    const seen = new Set(), C = sig.candles;
    aCandles.setData(C.filter(x=>!seen.has(x.t) && seen.add(x.t)).map(x=>({ time:T(x.t), open:x.o, high:x.h, low:x.l, close:x.c })));
    aEma.setData(sig.I.e200.map((v,i)=> v==null ? null : { time:T(k[i].t), value:v }).filter(Boolean));
    const map = tr => ({ ...tr, T1:T(tr.t), T2: tr.exitT!=null ? T(tr.exitT) : null });
    tradePrim.set({
      trades: A.trades.slice(-60).map(map),
      open: A.open ? { ...map(A.open), open:true } : null,
      breaks: A.breaks.slice(-30).map(b=>({ ...b, T0:T(k[b.i0].t), T1:T(k[b.i1].t) })),
      showStructure: aOpts.structure,
    });
    channelAlgo.set(aOpts.channel ? channelData(sig) : null);
    // Entry / SL / TP tags for the open trade
    aLines.forEach(l=>aCandles.removePriceLine(l)); aLines = [];
    if (A.open){
      const o = A.open, add = (p,c,title,w=1,st=0)=> aLines.push(aCandles.createPriceLine({ price:p, color:c, lineWidth:w, lineStyle:st, axisLabelVisible:true, title }));
      add(o.entry, '#2962ff', 'Entry', 2);
      add(o.sl, '#ef5350', o.be ? 'SL (BE)' : 'SL', 1, 2);
      o.tp.forEach((p,i)=> add(p, '#26c281', 'TP'+(i+1), i===({TP1:0,TP2:1,TP3:2}[aOpts.exit]) ? 2 : 1, 2));
    }
    const key = state.asset.id + state.tf.id;
    if (key !== aKey){ algoResetView(); aKey = key; }
  }
  renderAlgoStats();
  algoAlert();
  placeAlgoCountdown();
}

/* live: move the last candle and the open trade's floating result */
function paintAlgo(b){
  if (aCandles) try{
    aCandles.update({ time:b.t+tzShift, open:b.o, high:b.h, low:b.l, close:b.c });
    const y = aCandles.priceToCoordinate(b.c), h = $('#algoChart').clientHeight;
    if (y==null || y<0 || y>h) aChart.priceScale('right').applyOptions({ autoScale:true });
  }catch(e){}
  const el = $('#aFloat');
  if (el && lastAlgo && lastAlgo.open) el.innerHTML = floatHTML(lastAlgo.open, b.c);
}

/* has the forming (not yet closed) candle already touched the stop or the target? */
function liveState(o){
  const C = lastSig && lastSig.candles, b = C && C[C.length-1];
  if (!o || !b || b.t <= o.t) return '';
  const tgt = o.tgt;
  if (o.s===1 ? b.l <= o.sl : b.h >= o.sl) return o.be ? 'be' : 'sl';
  if (o.s===1 ? b.h >= tgt : b.l <= tgt) return 'tp';
  return '';
}
function floatHTML(o, price){
  const st = liveState(o);
  if (st==='sl') return '<span class="neg">Stop hit (−1R)</span>';
  if (st==='be') return '<span class="muted">Closed at break-even</span>';
  if (st==='tp') return `<span class="pos">Target hit (+${(Math.abs(o.tgt-o.entry)/o.risk).toFixed(0)}R)</span>`;
  const r = o.s*(price-o.entry)/o.risk;
  return `<span class="${r>=0?'pos':'neg'}">${(r>=0?'+':'')+r.toFixed(2)}R</span>`;
}

/* ---------- stats & open trade panel ---------- */
function renderAlgoStats(){
  const A = lastAlgo; if (!A) return;
  const s = A.stats, cls = v => v>0 ? 'pos' : v<0 ? 'neg' : '';
  const name = aOpts.strategy==='CONF' ? 'Indicator Confluence' : 'Market Structure (BOS / CHoCH)';
  $('#algoTitle').textContent = `· ${state.asset.pair} ${state.tf.id} · ${name}`;
  let open = `<div class="a-open none">No open trade — waiting for the next ${aOpts.strategy==='CONF'?'signal':'structure break'}</div>`;
  if (A.open){
    const o = A.open, live = lastSig ? lastSig.live : o.entry;
    open = `<div class="a-open ${o.s===1?'buy':'sell'}">
      <span class="a-dir">${o.dir}</span>
      <span class="a-kv"><small>Setup</small>${o.type}</span>
      <span class="a-kv"><small>Entry</small>${fmt(o.entry)}</span>
      <span class="a-kv"><small>SL${o.be?' (BE)':''}</small>${fmt(o.sl)}</span>
      <span class="a-kv"><small>TP1</small>${fmt(o.tp[0])}</span>
      <span class="a-kv"><small>TP2</small>${fmt(o.tp[1])}</span>
      <span class="a-kv"><small>TP3</small>${fmt(o.tp[2])}</span>
      <span class="a-kv"><small>Floating</small><b id="aFloat" class="mono">${floatHTML(o, live)}</b></span>
    </div>`;
  }
  const k = lastSig.closed, d = t => new Date(t*1000).toLocaleDateString('en-GB',{day:'2-digit',month:'short'});
  $('#algoStats').innerHTML = open + `
    <div class="a-stats">
      <span><small>Trades</small><b>${s.n}</b></span>
      <span><small>Win rate</small><b>${s.winRate.toFixed(1)}%</b></span>
      <span><small>Net profit</small><b class="${cls(s.netR)}">${(s.netR>=0?'+':'')+s.netR.toFixed(1)}R</b></span>
      <span><small>Avg / trade</small><b class="${cls(s.avgR)}">${(s.avgR>=0?'+':'')+s.avgR.toFixed(2)}R</b></span>
      <span><small>Profit factor</small><b class="${s.pf>=1?'pos':'neg'}">${isFinite(s.pf)?s.pf.toFixed(2):'∞'}</b></span>
      <span><small>Max drawdown</small><b class="neg">-${s.maxDD.toFixed(1)}R</b></span>
      <span class="a-period">${d(k[0].t)} → ${d(k[k.length-1].t)} · fees incl.</span>
    </div>`;
}

/* alert when the algo opens a new trade (uses the Alerts switch) */
function algoAlert(){
  const o = lastAlgo && lastAlgo.open, key = o ? state.asset.id+state.tf.id+o.t+o.dir : '';
  const prev = lastAlgoOpen; lastAlgoOpen = key;
  if (!o || !prev || key===prev || !$('#alertToggle').checked) return;
  if (prev.slice(0, (state.asset.id+state.tf.id).length) !== state.asset.id+state.tf.id) return;   // just switched chart
  const msg = `ALGO ${o.dir} ${state.asset.pair} ${state.tf.id} @ ${fmt(o.entry)} | SL ${fmt(o.sl)} | TP1 ${fmt(o.tp[0])}`;
  beep(); if ('Notification' in window && Notification.permission==='granted') new Notification('SignalDesk Algo', { body:msg });
}

/* ---------- controls ---------- */
function syncAlgoControls(){
  $('#aStrat').value = aOpts.strategy; $('#aSens').value = String(aOpts.sens); $('#aExit').value = aOpts.exit;
  $('#aSens').disabled = aOpts.strategy==='CONF';
  document.querySelectorAll('#algoCtl .chip[data-o]').forEach(c=> c.classList.toggle('on', !!aOpts[c.dataset.o]));
}
function algoChanged(){ saveAOpts(); syncAlgoControls(); if (lastSig) renderAlgo(lastSig); }
$('#aStrat').addEventListener('change', e=>{ aOpts.strategy = e.target.value; algoChanged(); });
$('#aSens').addEventListener('change',  e=>{ aOpts.sens = +e.target.value; algoChanged(); });
$('#aExit').addEventListener('change',  e=>{ aOpts.exit = e.target.value; algoChanged(); });
document.querySelectorAll('#algoCtl .chip[data-o]').forEach(c=> c.addEventListener('click', ()=>{ aOpts[c.dataset.o] = !aOpts[c.dataset.o]; algoChanged(); }));
$('#aReset').addEventListener('click', algoResetView);

initAlgoChart(); syncAlgoControls();
if (lastSig) renderAlgo(lastSig);
