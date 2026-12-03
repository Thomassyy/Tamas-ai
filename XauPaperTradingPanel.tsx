import { useEffect, useRef, useState } from "react";
import { Bot, Play, Pause, ShieldCheck, Trash2 } from "lucide-react";
import { evaluatePaperLayerEntry } from "./paperLayerPolicy";

type Candle = { time:number; open:number; high:number; low:number; close:number };
type Direction = "BUY" | "SELL";
type Position = { id:string; direction:Direction; entry:number; sl:number; tp:number; volume:number; layer:number; signal:string; status:"OPEN"|"CLOSED"; exit?:number; pnl?:number; reason?:string };
type Saved = { positions:Position[]; lastCandle:number };
const KEY = "tamas-xau-paper-v2";
const fmt = (n:number) => n.toFixed(2);
function ema(values:number[], period:number) {
  const k=2/(period+1); let value=values.slice(0,period).reduce((a,b)=>a+b,0)/period;
  for(let i=period;i<values.length;i++) value=values[i]*k+value*(1-k);
  return value;
}
function getSignal(candles:Candle[]) {
  if(candles.length<55) return null;
  const values=candles.map(c=>c.close), last=candles[candles.length-1], prev=candles[candles.length-2];
  let gains=0, losses=0;
  for(let i=1;i<=14;i++){const d=values[i]-values[i-1];if(d>=0)gains+=d;else losses-=d;}
  let avgGain=gains/14, avgLoss=losses/14;
  for(let i=15;i<values.length;i++){const d=values[i]-values[i-1];avgGain=(avgGain*13+Math.max(0,d))/14;avgLoss=(avgLoss*13+Math.max(0,-d))/14;}
  const rsi=avgLoss===0?(avgGain===0?50:100):100-100/(1+avgGain/avgLoss);
  const ranges=candles.slice(1).map((c,i)=>Math.max(c.high-c.low,Math.abs(c.high-candles[i].close),Math.abs(c.low-candles[i].close)));
  const atr=ranges.slice(-14).reduce((a,b)=>a+b,0)/14;
  if(!Number.isFinite(atr)||atr<=0) return null;
  const e20=ema(values,20), e50=ema(values,50);
  const direction:Direction|null=last.close>e20&&e20>e50&&rsi>=50&&rsi<=70&&last.close>prev.high?"BUY":last.close<e20&&e20<e50&&rsi>=30&&rsi<=50&&last.close<prev.low?"SELL":null;
  return {direction,atr,rsi,time:last.time};
}
function loadSaved():Saved {
  try {
    const value=JSON.parse(localStorage.getItem(KEY)||"{}");
    return {positions:Array.isArray(value.positions)?value.positions:[],lastCandle:Number(value.lastCandle)||0};
  } catch { return {positions:[],lastCandle:0}; }
}
export function XauPaperTradingPanel() {
  const initial=useRef<Saved>(loadSaved()).current;
  const [enabled,setEnabled]=useState(false);
  const [positions,setPositions]=useState<Position[]>(initial.positions);
  const [tick,setTick]=useState<{bid:number;ask:number;age:number}|null>(null);
  const [signal,setSignal]=useState<ReturnType<typeof getSignal>>(null);
  const [error,setError]=useState("");
  const lastCandleRef=useRef(initial.lastCandle);
  const positionsRef=useRef(positions); positionsRef.current=positions;

  useEffect(()=>{localStorage.setItem(KEY,JSON.stringify({positions,lastCandle:lastCandleRef.current}));},[positions]);
  useEffect(()=>{
    if(!enabled)return;
    let stopped=false, busy=false;
    const poll=async()=>{
      if(busy)return; busy=true;
      try{
        const [tr,cr]=await Promise.all([
          fetch("/api/trading/mt5/tick/XAUUSD",{credentials:"include",cache:"no-store"}),
          fetch("/api/trading/mt5/candles/XAUUSD/M1?count=120",{credentials:"include",cache:"no-store"})
        ]);
        if(!tr.ok||!cr.ok)throw new Error("Az MT5 piaci adat nem érhető el.");
        const t=await tr.json(), f=await cr.json();
        const bid=Number(t.tick?.bid??t.bid), ask=Number(t.tick?.ask??t.ask), age=Number(t.ageSeconds);
        const candles=(f.candles??[]).map((c:Candle)=>c).filter((c:Candle)=>[c.time,c.open,c.high,c.low,c.close].every(Number.isFinite)).sort((a:Candle,b:Candle)=>a.time-b.time);
        if(f.closedCandlesOnly!==true||candles.length<55)throw new Error("A Bridge nem igazolta a lezárt M1 gyertyákat; nincs szimuláció.");
        if(f.mode!=="READ_ONLY"||t.mode!=="READ_ONLY"||!Number.isFinite(bid)||!Number.isFinite(ask)||bid<=0||ask<bid)throw new Error("Érvénytelen vagy nem READ_ONLY piaci adat.");
        if(!Number.isFinite(age)||age < -5||age > 30)throw new Error("Elavult XAUUSD árfolyam; a szimuláció biztonságból szünetel.");
        const analysis=getSignal(candles);
        if(!analysis||Date.now()/1000-analysis.time>180||analysis.time>Date.now()/1000+5)throw new Error("Nincs megfelelően friss, lezárt M1 gyertya.");
        if(stopped)return;
        setTick({bid,ask,age}); setSignal(analysis); setError("");
        const current=positionsRef.current;
        const closed=current.map(p=>{
          if(p.status!=="OPEN")return p;
          const px=p.direction==="BUY"?bid:ask;
          const hitStop=p.direction==="BUY"?px<=p.sl:px>=p.sl;
          const hitTarget=p.direction==="BUY"?px>=p.tp:px<=p.tp;
          if(!hitStop&&!hitTarget)return p;
          return {...p,status:"CLOSED" as const,exit:px,pnl:(p.direction==="BUY"?px-p.entry:p.entry-px)*p.volume*100,reason:hitStop?"STOP LOSS":"TAKE PROFIT"};
        });
        if(closed.some((p,i)=>p!==current[i]))setPositions(closed);

        if(analysis.time>lastCandleRef.current){
          lastCandleRef.current=analysis.time;
          const latestOpen=closed.filter(p=>p.status==="OPEN");
          if(analysis.direction){
            const decision=evaluatePaperLayerEntry({
              direction:analysis.direction,
              price:analysis.direction==="BUY"?ask:bid,
              atr:analysis.atr,
              openPositions:latestOpen.map(p=>({direction:p.direction,entryPrice:p.entry,riskPercent:1})),
              maxPositions:5,
              maxTotalRiskPercent:5,
              riskPerTradePercent:1,
            });
            if(decision.allowed){
              const direction=analysis.direction, entry=direction==="BUY"?ask:bid;
              const distance=analysis.atr*1.5, signalId=String(analysis.time);
              const layer=latestOpen.length+1;
              const next:Position={id:signalId+"-L"+layer,direction,entry,sl:direction==="BUY"?entry-distance:entry+distance,tp:direction==="BUY"?entry+distance*2:entry-distance*2,volume:0.01,layer,signal:signalId,status:"OPEN"};
              setPositions([...closed,next]);
            }
          }
        }
      }catch(e){if(!stopped)setError(e instanceof Error?e.message:"Piaci adat hiba");}
      finally{busy=false;}
    };
    void poll(); const id=window.setInterval(()=>void poll(),1000);
    return()=>{stopped=true;window.clearInterval(id);};
  },[enabled]);

  const open=positions.filter(p=>p.status==="OPEN");
  const closed=positions.filter(p=>p.status==="CLOSED");
  const realized=closed.reduce((s,p)=>s+(p.pnl??0),0);
  const floating=open.reduce((s,p)=>s+(tick?(p.direction==="BUY"?tick.bid-p.entry:p.entry-tick.ask)*p.volume*100:0),0);
  const reset=()=>{setPositions([]);lastCandleRef.current=0;localStorage.removeItem(KEY);};
  return <section className="lg:col-span-12 rounded-2xl border border-blue-200 dark:border-blue-900 bg-white dark:bg-slate-900 p-5 space-y-4">
    <div className="flex flex-wrap justify-between items-center gap-3">
      <div className="flex items-center gap-3"><Bot className="w-7 h-7 text-blue-600"/><div><h3 className="font-semibold">TAMÁS AI · XAUUSD rétegzett PAPER robot</h3><p className="text-xs text-slate-500">Többszintű BUY/SELL szimuláció · valódi MT5-megbízás nélkül</p></div></div>
      <div className="flex gap-2"><button type="button" onClick={()=>setEnabled(x=>!x)} className="rounded-xl px-4 py-2 text-xs font-semibold bg-blue-600 text-white">{enabled?<><Pause className="inline w-4 h-4"/> Szünet</>:<><Play className="inline w-4 h-4"/> PAPER indítása</>}</button><button type="button" disabled={enabled} onClick={reset} className="rounded-xl border px-3 py-2 text-xs disabled:opacity-40"><Trash2 className="inline w-4 h-4"/> Törlés</button></div>
    </div>
    <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{[["BID / ASK",tick?fmt(tick.bid)+" / "+fmt(tick.ask):"—"],["Nyitott pozíció",open.length+" / 5"],["Következő réteg","1 ATR után"],["Lezárt P/L",(realized>=0?"+":"")+fmt(realized)],["Lebegő P/L",(floating>=0?"+":"")+fmt(floating)]].map(([a,b])=><div key={a} className="rounded-xl bg-slate-50 dark:bg-slate-800 p-3"><p className="text-[11px] text-slate-500">{a}</p><p className="font-mono font-semibold">{b}</p></div>)}</div>
    <div className="flex flex-wrap gap-4 text-xs"><span><ShieldCheck className="inline w-4 h-4 text-emerald-600"/> Legfeljebb 5 azonos irányú réteg · 1% kockázat/réteg · max. 5% összesített kockázat</span><span>Jelzés: <b>{signal?.direction??"VÁRAKOZÁS"}</b> · RSI {signal?signal.rsi.toFixed(1):"—"}</span><span>Adatkor: {tick?tick.age.toFixed(1)+" mp":"—"}</span></div>
    {error&&<p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">{error}</p>}
    <div className="overflow-x-auto"><table className="w-full text-xs text-left"><thead><tr className="border-b text-slate-500"><th className="py-2">Állapot</th><th>Irány</th><th>Réteg</th><th>Lot</th><th>Belépő</th><th>Stop Loss</th><th>Take Profit</th><th>Eredmény</th></tr></thead><tbody>
      {positions.slice().reverse().slice(0,30).map(p=><tr key={p.id} className="border-b border-slate-100 dark:border-slate-800"><td className="py-2">{p.status==="OPEN"?"NYITVA":p.reason}</td><td className={p.direction==="BUY"?"text-emerald-600":"text-rose-600"}>{p.direction}</td><td>L{p.layer}</td><td>{p.volume.toFixed(2)}</td><td>{fmt(p.entry)}</td><td>{fmt(p.sl)}</td><td>{fmt(p.tp)}</td><td>{p.status==="OPEN"?"—":fmt(p.pnl??0)}</td></tr>)}
    </tbody></table>{!positions.length&&<p className="py-5 text-center text-xs text-slate-500">Még nincs szimulált ügylet.</p>}</div>
    <p className="text-[11px] text-slate-500">Kísérleti EMA20/EMA50 + RSI14 + kitörési jelzés. A további rétegek csak azonos irányban, a legutóbbi kedvező belépőtől legalább 1 ATR elmozdulás után nyílhatnak; ellenirányú hedge és lotduplázás nincs. A P/L becsült pontérték, nem számlapénz; jutalék, swap, csúszás és valódi brókeres kockázatméretezés nincs modellezve. Ez nem bizonyított stratégia. Kizárólag READ_ONLY piaci adatot olvas; valódi MT5-megbízást nem küld.</p>
  </section>;
}
