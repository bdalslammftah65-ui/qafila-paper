name: Live Spot Radar ($10 Balance - 50% Size)
on:
  workflow_dispatch:
  schedule:
    - cron: "1 */4 * * *" # يعمل تلقائياً بعد إغلاق كل شمعة 4 ساعات بدقيقة
jobs:
  radar:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/setup-node@v5
        with:
          node-version: 24
      - name: Run Live Spot Radar
        run: |
          cat > radar.mjs <<'EOF'
          import fs from "node:fs";

          const COINS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
          const BALANCE = 10;          // رصيدك الحقيقي
          const RISK_ALLOCATION = 0.50; // 50% من الرصيد ($5) لتجاوز الحد الأدنى في باينانس
          const FEE_RATE = 0.001;
          const SLIPPAGE = 0.0005;

          async function fetchBinanceData(symbol, interval = "4h", limit = 500) {
            const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
            const res = await fetch(url);
            if (!res.ok) throw new Error(`Binance API error (${res.status}) for ${symbol}`);
            const json = await res.json();
            if (!Array.isArray(json)) throw new Error(`Invalid response for ${symbol}`);

            return json.map(d => ({
              open: parseFloat(d[1]),
              high: parseFloat(d[2]),
              low: parseFloat(d[3]),
              close: parseFloat(d[4]),
              closeTime: d[6]
            }));
          }

          function calcSMA(data, period) {
            const sma = new Array(data.length).fill(0);
            for (let i = period - 1; i < data.length; i++) {
              let sum = 0;
              for (let j = 0; j < period; j++) sum += data[i - j].close;
              sma[i] = sum / period;
            }
            return sma;
          }

          function calcEMA(data, period) {
            const ema = new Array(data.length).fill(0);
            if (data.length < period) return ema;
            let sum = 0;
            for (let i = 0; i < period; i++) sum += data[i].close;
            ema[period - 1] = sum / period;
            const k = 2 / (period + 1);
            for (let i = period; i < data.length; i++) {
              ema[i] = (data[i].close * k) + (ema[i - 1] * (1 - k));
            }
            return ema;
          }

          function calcATR(data, period = 14) {
            const atr = new Array(data.length).fill(0);
            const tr = [];
            for (let i = 1; i < data.length; i++) {
              tr.push(Math.max(
                data[i].high - data[i].low,
                Math.abs(data[i].high - data[i - 1].close),
                Math.abs(data[i].low - data[i - 1].close)
              ));
            }
            for (let i = period; i < data.length; i++) {
              let sum = 0;
              for (let j = 0; j < period; j++) sum += tr[i - j - 1];
              atr[i] = sum / period;
            }
            return atr;
          }

          function calcRSI(data, period = 14) {
            const rsi = new Array(data.length).fill(50);
            let gains = 0, losses = 0;
            for (let i = 1; i <= period; i++) {
              const diff = data[i].close - data[i - 1].close;
              if (diff >= 0) gains += diff; else losses -= diff;
            }
            let avgGain = gains / period;
            let avgLoss = losses / period;
            rsi[period] = avgLoss === 0 ? 100 : 100 - (100 / (1 + (avgGain / avgLoss)));

            for (let i = period + 1; i < data.length; i++) {
              const diff = data[i].close - data[i - 1].close;
              const gain = diff >= 0 ? diff : 0;
              const loss = diff < 0 ? -diff : 0;
              avgGain = ((avgGain * (period - 1)) + gain) / period;
              avgLoss = ((avgLoss * (period - 1)) + loss) / period;
              rsi[i] = avgLoss === 0 ? 100 : 100 - (100 / (1 + (avgGain / avgLoss)));
            }
            return rsi;
          }

          async function runLiveBot() {
            const output = {
              timestamp: new Date().toISOString(),
              balance: BALANCE,
              signals: []
            };

            for (const coin of COINS) {
              try {
                const data = await fetchBinanceData(coin, "4h", 500);
                if (data.length < 205) continue;

                const sma200 = calcSMA(data, 200);
                const ema20 = calcEMA(data, 20);
                const ema50 = calcEMA(data, 50);
                const atr = calcATR(data, 14);
                const rsi = calcRSI(data, 14);

                const now = Date.now();
                const i = data[data.length - 1].closeTime < now ? data.length - 1 : data.length - 2;
                const livePrice = data[data.length - 1].close;
                const closedPrice = data[i].close;

                let signal = "WAIT";
                let entry = 0, sl = 0, tp = 0, size = 0;
                const tradeAmount = BALANCE * RISK_ALLOCATION;

                const crossUp = ema20[i - 1] <= ema50[i - 1] && ema20[i] > ema50[i];
                const isTrendUp = closedPrice > sma200[i];
                const isRsiGood = rsi[i] >= 50 && rsi[i] <= 70;

                if (crossUp && isTrendUp && isRsiGood && atr[i] > 0) {
                  signal = "BUY_SPOT";
                  entry = livePrice * (1 + SLIPPAGE);
                  sl = entry - (atr[i] * 1.5);
                  tp = entry + (atr[i] * 3.0);
                  size = tradeAmount / (entry * (1 + FEE_RATE));
                }

                output.signals.push({
                  coin,
                  price: livePrice.toFixed(2),
                  rsi: rsi[i].toFixed(1),
                  trendUp: isTrendUp,
                  signal,
                  orderUsdt: signal === "BUY_SPOT" ? tradeAmount.toFixed(2) : null,
                  entry: signal === "BUY_SPOT" ? entry.toFixed(2) : null,
                  sl: signal === "BUY_SPOT" ? sl.toFixed(2) : null,
                  tp: signal === "BUY_SPOT" ? tp.toFixed(2) : null,
                  size: signal === "BUY_SPOT" ? size.toFixed(6) : null,
                  action: signal === "BUY_SPOT"
                    ? `اذهب إلى باينانس واشترِ بـ $${tradeAmount.toFixed(2)} (حوالي ${size.toFixed(6)})، وضع SL و TP`
                    : "انتظر"
                });
              } catch (err) {
                output.signals.push({ coin, signal: "ERROR", error: err.message });
              }
            }

            fs.writeFileSync("radar-data.json", JSON.stringify(output, null, 2));
            console.log("✅ تم تحديث الرادار (تخصيص 50%)!");
            console.log(JSON.stringify(output, null, 2));

            let md = `### 📡 Live Spot Radar ($${BALANCE} | 50% = $${(BALANCE * RISK_ALLOCATION).toFixed(2)})\n\n`;
            md += `| العملة | السعر | RSI | الاتجاه (>SMA200) | الإشارة | الدخول | SL | TP | الحجم |\n`;
            md += `|---|---|---|---|---|---|---|---|---|\n`;
            for (const s of output.signals) {
              md += `| ${s.coin} | $${s.price ?? "-"} | ${s.rsi ?? "-"} | ${s.trendUp ? "صاعد" : "هابط"} | ${s.signal} | ${s.entry ?? "-"} | ${s.sl ?? "-"} | ${s.tp ?? "-"} | ${s.size ?? "-"} |\n`;
            }
            if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
          }

          runLiveBot().catch(err => {
            console.error(err);
            process.exit(1);
          });
          EOF
          node radar.mjs
