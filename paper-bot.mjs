// قافلة — بوت التداول التجريبي (يعمل داخل GitHub Actions كل 5 دقائق)
import fs from "node:fs";
const KEY = "state", FEE = 0.0005, SLIP = 0.0002, RISK = 0.02, LEV = 3, MAXH = 864e5, MINN = 20, EVO = 40, POP = 8;
const COINS = {
  BTC: { bn: "BTCUSDT", ok: "BTC-USDT-SWAP" },
  ETH: { bn: "ETHUSDT", ok: "ETH-USDT-SWAP" },
  BNB: { bn: "BNBUSDT", ok: "BNB-USDT-SWAP" }
};
const TFS = ["1d", "4h", "1h", "15m", "1m"];
const OKB = { "1d": "1D", "4h": "4H", "1h": "1H", "15m": "15m", "1m": "1m" };
const rnd = (a, b) => a + Math.random() * (b - a), cl = (v, a, b) => Math.max(a, Math.min(b, v));
const DEF = { w: [.25, .25, .25, .15, .10, .12, .05], thr: .16, sl: 1.5, tp: 2 };
const mut = (p) => ({ w: p.w.map(x => cl(x + rnd(-.25, .25), -1, 1)), thr: cl(p.thr + rnd(-.06, .06), .08, .6), sl: cl(p.sl + rnd(-.4, .4), .8, 3), tp: cl(p.tp + rnd(-.6, .6), .8, 5) });
const mean = (r) => r.reduce((a, b) => a + b, 0) / (r.length || 1);

async function fj(u, ms = 8000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(u, { signal: ctl.signal }); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(t); }
}

async function getRows(m, tf) {
  try { // OKX أولاً: بايننس وبايبت تحجبان خوادم GitHub الأمريكية
    const k = (await fj(`https://www.okx.com/api/v5/market/candles?instId=${m.ok}&bar=${OKB[tf]}&limit=220`)).data;
    if (k.length >= 51) return k.reverse().map(x => [+x[0], +x[1], +x[2], +x[3], +x[4], +x[5]]);
  } catch (_) {}
  try {
    const k = await fj(`https://fapi.binance.com/fapi/v1/klines?symbol=${m.bn}&interval=${tf}&limit=220`);
    if (Array.isArray(k) && k.length >= 51) return k.map(x => [+x[0], +x[1], +x[2], +x[3], +x[4], +x[5]]);
  } catch (_) {}
  return null;
}
async function getFunding(m) {
  try { return (+(await fj(`https://www.okx.com/api/v5/public/funding-rate?instId=${m.ok}`)).data[0].fundingRate || 0) * 100; } catch (_) { return 0; }
}

function ema(v, n) {
  if (v.length < n) return [];
  const k = 2 / (n + 1); let c = v.slice(0, n).reduce((a, b) => a + b, 0) / n; const o = [c];
  for (let i = n; i < v.length; i++) { c = (v[i] - c) * k + c; o.push(c); }
  return o;
}

function scoreTf(cnd) {
  const H = cnd.map(x=>x[1]), L = cnd.map(x=>x[2]), C = cnd.map(x=>x[3]), V = cnd.map(x=>x[4]), p = C.at(-1);
  const e9 = ema(C,9).at(-1), e21 = ema(C,21).at(-1), e50 = ema(C,50).at(-1), e200 = C.length>=200 ? ema(C,200).at(-1) : null;
  let ag=0, al=0;
  for (let i=1;i<=14;i++){ const d=C[i]-C[i-1]; ag+=Math.max(d,0); al+=Math.max(-d,0); }
  ag/=14; al/=14;
  for (let i=15;i<C.length;i++){ const d=C[i]-C[i-1]; ag=(ag*13+Math.max(d,0))/14; al=(al*13+Math.max(-d,0))/14; }
  const rsi14 = al===0 ? 100 : 100 - 100/(1 + ag/al);
  const ef = ema(C,12), es = ema(C,26), ml = es.map((v,i)=>ef[i+14]-v), macdV = ml.at(-1), macdS = ema(ml,9).at(-1);
  const w20 = C.slice(-20), mid = w20.reduce((a,b)=>a+b,0)/20, sd = Math.sqrt(w20.reduce((a,b)=>a+(b-mid)**2,0)/20);
  const bbPct = sd ? (p-(mid-2*sd))/(4*sd) : 0.5;
  const ks = [];
  for (let i=C.length-3;i<C.length;i++){ const hh=Math.max(...H.slice(i-13,i+1)), ll=Math.min(...L.slice(i-13,i+1)); ks.push(((C[i]-ll)/(hh-ll||1))*100); }
  const stk=ks[2], std=(ks[0]+ks[1]+ks[2])/3;
  const trs=[], pdm=[], mdm=[];
  for (let i=1;i<C.length;i++){
    trs.push(Math.max(H[i]-L[i], Math.abs(H[i]-C[i-1]), Math.abs(L[i]-C[i-1])));
    const up=H[i]-H[i-1], dn=L[i-1]-L[i]; pdm.push(up>dn&&up>0?up:0); mdm.push(dn>up&&dn>0?dn:0);
  }
  let atr14 = trs.slice(0,14).reduce((a,b)=>a+b,0)/14;
  for (let i=14;i<trs.length;i++) atr14=(atr14*13+trs[i])/14;
  let ts=trs.slice(0,14).reduce((a,b)=>a+b,0), ps=pdm.slice(0,14).reduce((a,b)=>a+b,0), ms=mdm.slice(0,14).reduce((a,b)=>a+b,0);
  const dxs=[];
  for (let i=14;i<trs.length;i++){ ts=ts-ts/14+trs[i]; ps=ps-ps/14+pdm[i]; ms=ms-ms/14+mdm[i]; const pdi=100*ps/(ts||1), mdi=100*ms/(ts||1); dxs.push(100*Math.abs(pdi-mdi)/(pdi+mdi||1)); }
  let adx14 = dxs.slice(0,14).reduce((a,b)=>a+b,0)/14;
  for (let i=14;i<dxs.length;i++) adx14=(adx14*13+dxs[i])/14;
  const pdi=100*ps/(ts||1), mdi=100*ms/(ts||1);
  const tps=H.slice(-20).map((h,i)=>(h+L[L.length-20+i]+C[C.length-20+i])/3), tpAvg=tps.reduce((a,b)=>a+b,0)/20, mdev=tps.reduce((a,b)=>a+Math.abs(b-tpAvg),0)/20||1;
  const cci20=(tps[19]-tpAvg)/(0.015*mdev), willR=((Math.max(...H.slice(-14))-p)/(Math.max(...H.slice(-14))-Math.min(...L.slice(-14))||1))*-100;
  const obv=[0];
  for (let i=1;i<C.length;i++) obv.push(obv[i-1]+(C[i]>C[i-1]?V[i]:C[i]<C[i-1]?-V[i]:0));
  let sc=0;
  sc += e9>e21&&e21>e50 ? 20 : e9<e21&&e21<e50 ? -20 : e9>e21 ? 10 : -10;
  if (e200!==null) sc += p>e200 ? 10 : -10;
  sc += macdV>macdS ? 15 : -15;
  sc += rsi14<30 ? 12 : rsi14>70 ? -12 : rsi14>52 ? 6 : rsi14<48 ? -6 : 0;
  sc += stk<20&&stk>std ? 8 : stk>80&&stk<std ? -8 : stk>std ? 4 : -4;
  if (adx14>=20) sc += pdi>mdi ? 10 : -10;
  sc += bbPct<0.15 ? 8 : bbPct>0.85 ? -8 : 0;
  sc += cci20<-100&&willR<-80 ? 7 : cci20>100&&willR>-20 ? -7 : 0;
  sc += (p>(H.at(-1)+L.at(-1))/2&&p>C.at(-2)?5:-5) + (obv.at(-1)>obv.at(-10)?5:-5);
  return { score: sc, price: p, atr: atr14 };
}

// ---------- الاستراتيجيات ----------
function fresh() {
  const S = { nid: 1, gen: 0, tc: 0, evoAt: 0, strats: [], open: [], closed: [], log: [], upd: 0 };
  const mk = (p) => ({ id: S.nid++, g: 0, w: p.w.slice(), thr: p.thr, sl: p.sl, tp: p.tp, eq: 10, n: 0, win: 0, rets: [] });
  S.strats.push(mk(DEF)); while (S.strats.length < POP) S.strats.push(mk(mut(DEF)));
  return S;
}
const lcb = (s) => { const r = s.rets; if (s.n < MINN || r.length < 2) return -1e9; const m = mean(r); return m - Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)) / Math.sqrt(r.length); };

function close(S, p, px, why) {
  S.open = S.open.filter(o => o !== p);
  const s = S.strats.find(x => x.id === p.sid); if (!s) return;
  const pnl = p.side * (px - p.e) * p.q - p.q * p.e * FEE - px * p.q * FEE, pr = pnl / s.eq * 100;
  s.eq += pnl; s.n++; if (pnl > 0) s.win++; s.rets.push(pr); if (s.rets.length > 60) s.rets.shift();
  S.tc++; S.closed.push({ sid: s.id, coin: p.coin, side: p.side, pr, why }); if (S.closed.length > 30) S.closed.shift();
}

function resolve(S, D) {
  for (const p of [...S.open]) {
    const d = D[p.coin], from = Math.ceil(p.ts / 6e4) * 6e4; let done = false;
    for (const [t, , h, l] of (d ? d.m1 : [])) {
      if (t < from) continue;
      if (p.side > 0 ? l <= p.sl : h >= p.sl) { close(S, p, p.sl * (1 - p.side * SLIP), "وقف"); done = true; break; }
      if (p.side > 0 ? h >= p.tp : l <= p.tp) { close(S, p, p.tp, "هدف"); done = true; break; }
    }
    if (!done && d && Date.now() - p.ts > MAXH) close(S, p, d.price, "وقت");
  }
}

function enter(S, D) {
  for (const s of S.strats) for (const d of Object.values(D)) {
    if (s.eq < 2 || S.open.some(p => p.sid === s.id && p.coin === d.coin)) continue;
    const den = s.w.reduce((a, b) => a + Math.abs(b), 0) || 1, sc = s.w.reduce((a, w, i) => a + w * d.x[i], 0) / den;
    if (Math.abs(sc) < s.thr) continue;
    const side = sc > 0 ? 1 : -1, e = d.price * (1 + side * SLIP), sd = s.sl * d.atr, q = Math.min(s.eq * RISK / (sd / e), s.eq * LEV) / e;
    S.open.push({ sid: s.id, coin: d.coin, side, e, sl: e - side * sd, tp: e + side * s.tp * d.atr, q, ts: Date.now() });
  }
}

function evolve(S) {
  const q = S.strats.filter(s => s.n >= MINN);
  if (q.length < 5 || S.tc < S.evoAt + EVO) return;
  q.sort((a, b) => lcb(b) - lcb(a));
  const dead = q.slice(-2).map(s => s.id), b = q[0];
  S.strats = S.strats.filter(s => !dead.includes(s.id));
  S.gen++; S.evoAt = S.tc;
  for (const par of [q[0], q[1]]) { const n = mut(par); S.strats.push({ id: S.nid++, g: S.gen, w: n.w, thr: n.thr, sl: n.sl, tp: n.tp, eq: 10, n: 0, win: 0, rets: [] }); }
  S.log.push({ g: S.gen, id: b.id, w: 100 * b.win / b.n, a: mean(b.rets) }); if (S.log.length > 20) S.log.shift();
}

// ---------- التشغيل ----------
const FILE = "state.json";
let S; try { S = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (_) { S = null; }
if (!S || !S.strats) S = fresh();
const before = JSON.stringify(S), D = {};
await Promise.all(Object.entries(COINS).map(async ([coin, m]) => {
  const [rows, fr] = await Promise.all([Promise.all(TFS.map(tf => getRows(m, tf))), getFunding(m)]);
  const sc = rows.map(r => { try { if (!r) return null; const s = scoreTf(r.slice(0, -1).map(x => x.slice(1))); return Number.isFinite(s.score) && s.atr > 0 ? s : null; } catch (_) { return null; } });
  const m1 = rows[4];
  if (!m1 || sc.filter(Boolean).length < 2) return;
  const ref = [sc[2], sc[1], sc[3], sc[0], sc[4]].find(Boolean);
  D[coin] = { coin, price: m1.at(-1)[4], atr: ref.atr, m1, x: [...sc.map(s => (s ? s.score : 0) / 100), 0, fr > .05 ? -1 : fr < -.02 ? 1 : 0] };
}));
console.log("coins ok:", Object.keys(D).join(",") || "none");
resolve(S, D); enter(S, D); evolve(S);
if (JSON.stringify(S) !== before) { S.upd = Date.now(); fs.writeFileSync(FILE, JSON.stringify(S)); console.log("state changed"); }
else console.log("no change");
