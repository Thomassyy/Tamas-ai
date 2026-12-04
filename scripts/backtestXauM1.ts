import { readFile, writeFile } from "node:fs/promises";

type Candle = { time: number; open: number; high: number; low: number; close: number };
type Direction = "BUY" | "SELL";
type Trade = { direction: Direction; entryTime: number; entry: number; sl: number; tp: number; atr: number; exitTime?: number; exit?: number; outcome?: "SL" | "TP"; r?: number; ambiguous?: boolean };

const num = (v: string, label: string) => {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Invalid ${label}: ${v}`);
  return n;
};
function parseCsv(source: string): Candle[] {
  const lines = source.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  if (lines.length < 81) throw new Error("CSV must contain a header and at least 80 candles.");
  const headers = lines[0].split(",").map(x => x.trim().toLowerCase());
  const col = (names: string[]) => {
    const i = headers.findIndex(h => names.includes(h));
    if (i < 0) throw new Error(`Missing CSV column: ${names.join("/")}`);
    return i;
  };
  const ti = col(["datetime", "timestamp", "time", "date"]);
  const oi = col(["open"]), hi = col(["high"]), li = col(["low"]), ci = col(["close"]);
  const rows: Candle[] = [];
  for (let line = 1; line < lines.length; line++) {
    if (!lines[line].trim()) continue;
    const cells = lines[line].split(",");
    const rawTime = cells[ti]?.trim();
    const parsed = /^\d{10,13}$/.test(rawTime) ? Number(rawTime) : Date.parse(rawTime);
    if (!Number.isFinite(parsed)) throw new Error(`Invalid timestamp at CSV line ${line + 1}`);
    const time = Math.floor(parsed > 1e12 ? parsed / 1000 : parsed);
    const open = num(cells[oi], "open"), high = num(cells[hi], "high"), low = num(cells[li], "low"), close = num(cells[ci], "close");
    if (Math.min(open, high, low, close) <= 0 || high < Math.max(open, close, low) || low > Math.min(open, close, high))
      throw new Error(`Invalid OHLC at CSV line ${line + 1}`);
    rows.push({ time, open, high, low, close });
  }
  rows.sort((a,b) => a.time-b.time);
  for (let i=1;i<rows.length;i++) if (rows[i].time <= rows[i-1].time) throw new Error("Duplicate timestamps in CSV.");
  return rows;
}
function ema(v:number[], p:number):number {
  let x=v.slice(0,p).reduce((a,b)=>a+b,0)/p; const k=2/(p+1);
  for(let i=p;i<v.length;i++) x=v[i]*k+x*(1-k);
  return x;
}
function rsi(v:number[]):number {
  let g=0,l=0;
  for(let i=1;i<=14;i++){const d=v[i]-v[i-1];g+=Math.max(0,d);l+=Math.max(0,-d);}
  let ag=g/14,al=l/14;
  for(let i=15;i<v.length;i++){const d=v[i]-v[i-1];ag=(ag*13+Math.max(0,d))/14;al=(al*13+Math.max(0,-d))/14;}
  return al===0?(ag===0?50:100):100-100/(1+ag/al);
}
function indicators(c:Candle[]) {
  const v=c.map(x=>x.close), last=c[c.length-1], e20=ema(v,20),e50=ema(v,50),r=rsi(v);
  const tr:number[]=[],pdm:number[]=[],mdm:number[]=[];
  for(let i=1;i<c.length;i++){
    tr.push(Math.max(c[i].high-c[i].low,Math.abs(c[i].high-c[i-1].close),Math.abs(c[i].low-c[i-1].close)));
    const up=c[i].high-c[i-1].high,down=c[i-1].low-c[i].low;
    pdm.push(up>down&&up>0?up:0); mdm.push(down>up&&down>0?down:0);
  }
  const atr=tr.slice(-14).reduce((a,b)=>a+b,0)/14;
  let ts=tr.slice(0,14).reduce((a,b)=>a+b,0),ps=pdm.slice(0,14).reduce((a,b)=>a+b,0),ms=mdm.slice(0,14).reduce((a,b)=>a+b,0);
  const dx:number[]=[];
  const add=()=>{const p=ts?100*ps/ts:0,m=ts?100*ms/ts:0;dx.push(p+m?100*Math.abs(p-m)/(p+m):0);};
  add();
  for(let i=14;i<tr.length;i++){ts=ts-ts/14+tr[i];ps=ps-ps/14+pdm[i];ms=ms-ms/14+mdm[i];add();}
  if(dx.length<14||atr<=0)return null;
  let adx=dx.slice(0,14).reduce((a,b)=>a+b,0)/14;
  for(let i=14;i<dx.length;i++)adx=(adx*13+dx[i])/14;
  const prior=c.slice(-4,-1), priorHigh=Math.max(...prior.map(x=>x.high)),priorLow=Math.min(...prior.map(x=>x.low));
  const range=last.high-last.low,body=Math.abs(last.close-last.open),loc=range?(last.close-last.low)/range:.5;
  const slope=e20-ema(v.slice(0,-5),20),valid=body>=atr*.25&&body<=atr*1.5&&range>0;
  const buy=last.close>e20&&e20>e50&&slope>0&&r>=52&&r<=68&&adx>=18&&last.close>priorHigh&&valid&&loc>=.65;
  const sell=last.close<e20&&e20<e50&&slope<0&&r>=32&&r<=48&&adx>=18&&last.close<priorLow&&valid&&loc<=.35;
  return {atr, direction:buy?"BUY":sell?"SELL":null as Direction|null};
}
function summarize(trades:Trade[]) {
  const closed=trades.filter(t=>t.outcome), wins=closed.filter(t=>t.outcome==="TP").length, losses=closed.length-wins;
  const netR=closed.reduce((s,t)=>s+(t.r??0),0);
  let equity=0,peak=0,maxDrawdown=0;
  for(const t of closed){equity+=t.r??0;peak=Math.max(peak,equity);maxDrawdown=Math.max(maxDrawdown,peak-equity);}
  return {trades:closed.length,wins,losses,winRatePct:closed.length?Number((wins/closed.length*100).toFixed(2)):0,netR:Number(netR.toFixed(2)),maxDrawdownR:Number(maxDrawdown.toFixed(2)),profitFactor:losses?Number((wins*2.5/losses).toFixed(2)):wins? "Infinity":0};
}
export function runBacktest(candles:Candle[]) {
  if(candles.length<100) throw new Error("At least 100 valid candles are required.");
  const trades:Trade[]=[]; let open:Trade[]=[];
  // A 250-bar rolling warm-up keeps EMA/RSI/ADX initialization error negligible.
  // It avoids quadratic work over multi-month M1 histories.
  for (let i = 250; i < candles.length - 1; i++) {
    const bar=candles[i];
    for(const t of open){
      const sl=t.direction==="BUY"?bar.low<=t.sl:bar.high>=t.sl;
      const tp=t.direction==="BUY"?bar.high>=t.tp:bar.low<=t.tp;
      if(sl||tp){t.outcome=sl?"SL":"TP";t.r=sl?-1:2.5;t.exit=sl?t.sl:t.tp;t.exitTime=bar.time;t.ambiguous=sl&&tp;trades.push(t);}
    }
    open=open.filter(t=>!t.outcome);
    const sig=indicators(candles.slice(i-249,i+1));
    if(!sig?.direction)continue;
    const direction=sig.direction, entryBar=candles[i+1];
    if(open.length>=5||open.some(t=>t.direction!==direction))continue;
    if(open.reduce((s,t)=>s+1,0)>=5)continue;
    if(open.length&&((direction==="BUY"&&entryBar.open-Math.max(...open.map(t=>t.entry))<sig.atr)||(direction==="SELL"&&Math.min(...open.map(t=>t.entry))-entryBar.open<sig.atr)))continue;
    // Entry is next candle open to avoid using the signal candle's closing price.
    // Match the live engine: stop beyond the recent five-bar structure with
    // a 0.10 ATR buffer; skip structures outside the 0.50-1.20 ATR risk band.
    const entry=entryBar.open;
    const structure=candles.slice(i-5,i);
    const structureLow=Math.min(...structure.map(x=>x.low));
    const structureHigh=Math.max(...structure.map(x=>x.high));
    const buffer=sig.atr*0.10;
    const sl=direction==="BUY"?structureLow-buffer:structureHigh+buffer;
    const dist=direction==="BUY"?entry-sl:sl-entry;
    if(!Number.isFinite(dist)||dist<sig.atr*0.5||dist>sig.atr*1.2)continue;
    const tp=direction==="BUY"?entry+dist*2.5:entry-dist*2.5;
    open.push({direction,entryTime:entryBar.time,entry,sl,tp,atr:sig.atr});
  }
  return {totalCandles:candles.length,from:new Date(candles[0].time*1000).toISOString(),to:new Date(candles.at(-1)!.time*1000).toISOString(),dataGaps:candles.slice(1).filter((c,i)=>c.time-candles[i].time>60).length,all:summarize(trades),buy:summarize(trades.filter(t=>t.direction==="BUY")),sell:summarize(trades.filter(t=>t.direction==="SELL")),unclosed:open.length,assumptions:"Entry next M1 open; SL beyond recent five-bar structure plus 0.10 ATR; skip SL distances outside 0.50-1.20 ATR; TP 2.5R; same-bar SL/TP resolved as SL; five structure bars exclude signal bar; TP 2.5R; no spread, commission or slippage; max 5 same-direction layers, 1 ATR favorable spacing. Results are optimistic until spread, commission and slippage are included."};
}
async function main(){
  const input=process.argv[2]??"data/XAUUSD_1m.csv";
  const output=process.argv[3]??"backtest-report.json";
  const candles=parseCsv(await readFile(input,"utf8"));
  const report=runBacktest(candles);
  await writeFile(output,JSON.stringify(report,null,2));
  process.stdout.write(JSON.stringify(report,null,2)+"\n");
}
if(import.meta.main) main().catch(e=>{process.stderr.write(String(e?.stack??e)+"\n");process.exit(1);});
