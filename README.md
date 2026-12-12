# SignalDesk — Gold & Crypto Trading Signals

A static website (no server needed) that shows:

- **TradingView charts**: the full TradingView Pro chart, a live ticker tape and TradingView's own Technical Rating gauge.
- **Signal Chart**: candles with EMA 50/200, BUY/SELL arrows from past signals, Entry / Stop Loss / TP1–TP3 lines, plus **auto Fibonacci**, **support/resistance zones**, **auto trendlines** and shaded **Fair Value Gaps (FVG)** (each can be switched on/off).
- **Trade signal**: BUY / SELL / NO TRADE with entry, stop loss, three take-profit levels and a confidence meter.
- **Timeframes**: 1m, 3m, 5m, 15m, 30m, 45m, 1H, 4H, 1D. (45m candles are built from 3 × 15m candles, aligned like TradingView. The TradingView rating widget has no 3m or 45m, so it shows 5m and 1H for those.)
- **Strategy backtest**: replays the rules on up to 1000 past candles — win rate, total profit (R), return at 1% risk, profit factor, max drawdown, worst losing streak, equity curve and trade list. Choose exit at TP1/TP2/TP3 or scale-out, and set fees.
- **Multi-timeframe table**: the signal for every timeframe at once.
- **Position size calculator**: works out how much to buy from your balance and risk %.
- **Alerts**: a browser notification and a beep when the signal flips (the tab must stay open).

Assets: Gold (XAU/USD), BTC, ETH, SOL, BNB, XRP. Prices stream live (tick by tick).

## Files

```
index.html            page layout (loads the files below)
style/style.css       all styling
js/engine.js          indicators, signal rules, S/R, Fibonacci, trendlines, FVG, backtest
js/algo.js            Algo strategies (Market Structure BOS/CHoCH, Confluence) + trade simulator
js/app.js             market data, live prices, Signal Chart, panels
js/algo-chart.js      Algo Trade Chart (position boxes, markers, open-trade tags)
```

The folder names must be exactly `style` and `js`. If the page shows as plain unstyled text, a file is missing or in the wrong folder.

## Algo Trade Chart

The top chart runs a full strategy over the loaded candles and draws every trade as a position box (red = risk to stop loss, green = reward to target), with ▲/▼ entry tags, ✕ exits with the result in R, BOS/CHoCH structure lines and Entry/SL/TP tags for the open trade. Above the chart you get the open trade (entry, SL, TP1–3, live floating R) and the strategy's stats (trades, win rate, net R, profit factor, max drawdown).

- **Market Structure (BOS/CHoCH)**: buy when a candle closes above the last confirmed swing high, sell below the last swing low; needs a strong candle (body ≥ 0.25× ATR); optional EMA 200 trend filter. Stop beyond the opposite swing (1–3× ATR), targets 1R/2R/3R, optional break-even after TP1, reverse on opposite signal.
- **Indicator Confluence**: the Trade Signal panel's rules, for comparison.
- Settings (strategy, sensitivity 3/5/8, exit TP1/TP2/TP3, filters) are remembered in your browser.

## Publish on GitHub Pages (free)

1. Sign in at github.com and tap **New repository**. Name it something like `signaldesk`, set it to **Public**, and tap **Create**.
2. Upload the files, keeping the folders:
   - **On a computer:** unzip `signaldesk.zip`, click **Add file → Upload files**, and drag in `index.html`, `README.md` and the `style` and `js` folders together. GitHub keeps the folders. Click **Commit changes**.
   - **On a phone:** upload `index.html` to the main page. Then tap **Add file → Create new file**, type `style/style.css` as the name (typing `/` creates the folder), paste the contents of style.css and commit. Do the same for `js/engine.js`, `js/algo.js`, `js/app.js` and `js/algo-chart.js`. Or create the folder with one file, open it, and use **Add file → Upload files** inside it to upload the rest.
3. Go to **Settings → Pages**. Under *Build and deployment*, set Source to **Deploy from a branch**, choose branch **main** and folder **/ (root)**, then tap **Save**.
4. Wait 1–2 minutes. Your site will be at `https://YOUR-USERNAME.github.io/signaldesk/`.

To use your own domain, enter it under **Settings → Pages → Custom domain**.

## Customise

All settings are at the top of the `<script>` section in `index.html`:

- `ASSETS`: add a coin, e.g. `{ id:'DOGE', name:'Dogecoin', pair:'DOGE/USDT', tv:'BINANCE:DOGEUSDT', data:'DOGEUSDT' }`.
- `TFS`: the timeframes.
- `REFRESH_MS`: how often the data refreshes.
- Signal rules are in `scoreAt()` and the SL/TP rules are in `buildSignal()`.

## How the signal works

Six indicators each vote +1 (bullish), −1 (bearish) or 0, using closed candles only:
price vs EMA 200, EMA 50 vs EMA 200, EMA 9 vs EMA 21, MACD histogram, RSI 14 (>55 / <45), SuperTrend (10, 3).

- Net score of **+3 or more → BUY**, **−3 or less → SELL**, anything in between → NO TRADE.
- BUY is blocked when RSI > 75 and SELL when RSI < 25.
- ADX < 20 (a ranging market) reduces confidence. "STRONG" means a score of ±5 or more with ADX ≥ 25.
- **Stop loss**: beyond the swing high/low of the last 10 candles, or behind the nearest support/resistance zone, between 1.5× and 3× ATR(14) from entry.
- **Take profit**: the next support/resistance zones and Fibonacci levels (retracements and 1.272 / 1.618 extensions) that are at least 1R away; if no structure, 1.5R / 2.5R / 3.5R. Each TP shows its source and R:R.

## Zoom on phones

- Drag **up / down on the price column** (right side) to zoom the price in / out — double-tap it to reset.
- **+ / − / ⟲** buttons (bottom-left of each chart) zoom the price on any device.
- **Pinch** on the chart zooms time; swipe sideways to scroll back in time. Swiping up/down on the candles scrolls the page.

## Chart tools

- **S/R zones**: swing highs/lows (5 candles each side) grouped by price; ×2, ×3 = number of touches (more = stronger). Orange = resistance, blue = support.
- **Fibonacci**: drawn automatically on the biggest swing of the last 150 candles. The 0.618 line is highlighted.
- **Channel**: auto trend channel — regression line through the current trend leg with parallel upper/lower lines (≈97% of candles inside), softly shaded and extended 40 candles into the future. Shown on both charts (Channel button).
- **FVG**: 3-candle imbalances where candle 1 and candle 3 don't overlap. Green box = bullish gap (support), red box = bearish gap (resistance). Gaps under 0.15× ATR are ignored, partly filled gaps shrink, and fully filled gaps disappear. The 10 most recent unfilled gaps are shown.
- **Trendlines**: through two rising swing lows (green) or two falling swing highs (red) that price has not closed through.

## Backtest notes

- Uses the same rules as the live signal, without look-ahead (a swing point only counts once it is confirmed).
- Entry at the signal candle's close. If stop and target are hit in the same candle, it counts as a loss.
- "Scale out" closes ⅓ at each TP and moves the stop to break-even after TP1.
- Fewer than ~30 trades is not enough to trust the numbers. Test several assets and timeframes.

## Data notes

- Crypto prices come from the Binance public API. If one Binance endpoint is blocked in your country, the site tries the others automatically.
- Gold uses Binance's **XAUUSDT gold perpetual contract**, which tracks spot XAU/USD 24/7. If that contract is blocked in your country, the site falls back to the PAXG token (can be $10–30 away from spot) and shows a warning.
- Prices **stream live** over Binance WebSockets (gold uses the futures `/market` stream path), with a 2-second polling backup if the stream goes quiet. A countdown shows when the current candle closes; the signal, levels and backtest are recalculated each time a candle closes (plus a full refresh every 30 seconds).

## Disclaimer

This is for education only and is not financial advice. Automated signals can be wrong. Backtest a strategy and use a demo account before you risk real money.
