import { readFile, writeFile } from "node:fs/promises";
import {
  evaluateBasketExit,
  evaluateVideoStyleLayer,
  type ManagedLayer,
  type VideoStyleConfig,
} from "../videoStyleHedgingPolicy";

export type XauCandle = { time:number; open:number; high:number; low:number; close:number; spread?:number };
export type Side = "BUY" | "SELL";
export type Signal = { side:Side; atr:number; adx:number; plusDi:number; minusDi:number; rsi:number } | null;
export type SimTrade = { id:string; side:Side; entryTime:number; exitTime:number; entry:number; exit:number; stop:number; target:number; netR:number; grossR:number; exitReason:"SL"|"TP"|"BASKET"|"END"; };
export type SideStats = { trades:number; wins:number; losses:number; winRate:number; netR:number; profitFactor:number; expectancyR:number };
export type BacktestReport = { candles:number; gaps:number; buy:SideStats; sell:SideStats; combined:SideStats; trades:SimTrade[]; assumptions:string[] };

export const DEFAULT_VIDEO_STYLE_CONFIG: VideoStyleConfig = {
  maxPositions:5, maxRiskPerLayerPercent:0.5, maxTotalOpenRiskPercent:2,
  maxDailyLossPercent:2, layerStepAtr:1, maxAdverseAtrForLayering:1.5,
  basketMode:"RATCHET", basketTargetMoney:2, ratchetArmMoney:1.5, ratchetGivebackMoney:0.5,
};

export type BacktestConfig = {
  policy:VideoStyleConfig; stopAtr:number; rewardRisk:number; maxHoldBars:number;
  spreadPrice:number; slippagePrice:number; commissionR:number;
  startIndex:number;
};
export const DEFAULT_BACKTEST_CONFIG:BacktestConfig = {
  policy:DEFAULT_VIDEO_STYLE_CONFIG, stopAtr:1.5, rewardRisk:2, maxHoldBars:30,
  spreadPrice:0.25, slippagePrice:0.03, commissionR:0.02, startIndex:250,
};

function ema(v:number[],p:number):number {
  if(v.length<p) return NaN;
  let x=v.slice(0,p).reduce((a,b)=>a+b,0)/p; const k=2/(p+1);
  for(let i=p;i<v.length;i++) x=v[i]*k+x*(1-k);
  return x;
}
function rsi(v:number[]):number {
  if(v.length<15)return NaN;
  let g=0,l=0;
  for(let i=1;i<=14;i++){const d=v[i]-v[i-1];g+=Math.max(0,d);l+=Math.max(0,-d);}
  let ag=g/14,al=l/14;
  for(let i=15;i<v.length;i++){const d=v[i]-v[i-1];ag=(ag*13+Math.max(0,d))/14;al=(al*13+Math.max(0,-d))/14;}
  return al===0?(ag===0?50:100):100-100/(1+ag/al);
}
export function analyzeVideoStyleSignal(candles:XauCandle[]):Signal {
  if(candles.length<60)return null;
  const closes=candles.map(c=>c.close), last=candles.at(-1)!;
  const e20=ema(closes,20),e50=ema(closes,50),r=rsi(closes);
  const tr:number[]=[], plus:number[]=[], minus:number[]=[];
  for(let i=1;i<candles.length;i++){
    const c=candles[i],p=candles[i-1];
    tr.push(Math.max(c.high-c.low,Math.abs(c.high-p.close),Math.abs(c.low-p.close)));
    const up=c.high-p.high,down=p.low-c.low;
    plus.push(up>down&&up>0?up:0); minus.push(down>up&&down>0?down:0);
  }
  let smoothTr=tr.slice(0,14).reduce((a,b)=>a+b,0);
  let smoothP=plus.slice(0,14).reduce((a,b)=>a+b,0);
  let smoothM=minus.slice(0,14).reduce((a,b)=>a+b,0);
  const dx:number[]=[];
  const add=()=>{const p=smoothTr?100*smoothP/smoothTr:0,m=smoothTr?100*smoothM/smoothTr:0;dx.push(p+m?100*Math.abs(p-m)/(p+m):0);};
  add();
  for(let i=14;i<tr.length;i++){smoothTr=smoothTr-smoothTr/14+tr[i];smoothP=smoothP-smoothP/14+plus[i];smoothM=smoothM-smoothM/14+minus[i];add();}
  if(dx.length<14)return null;
  let adx=dx.slice(0,14).reduce((a,b)=>a+b,0)/14;
  for(let i=14;i<dx.length;i++)adx=(adx*13+dx[i])/14;
  const atr=tr.slice(-14).reduce((a,b)=>a+b,0)/14;
  const plusDi=smoothTr?100*smoothP/smoothTr:0,minusDi=smoothTr?100*smoothM/smoothTr:0;
  const prev=candles.slice(-4,-1),priorHigh=Math.max(...prev.map(x=>x.high)),priorLow=Math.min(...prev.map(x=>x.low));
  const range=last.high-last.low,body=Math.abs(last.close-last.open),loc=range?(last.close-last.low)/range:0.5;
  const valid=atr>0&&body>=atr*0.2&&body<=atr*1.6;
  const buy=last.close>e20&&e20>e50&&r>=52&&r<=70&&adx>=18&&plusDi>minusDi&&last.close>priorHigh&&valid&&loc>=0.6;
  const sell=last.close<e20&&e20<e50&&r>=30&&r<=48&&adx>=18&&minusDi>plusDi&&last.close<priorLow&&valid&&loc<=0.4;
  if(!buy&&!sell)return null;
  return {side:buy?"BUY":"SELL",atr,adx,plusDi,minusDi,rsi:r};
}
function stats(trades:SimTrade[]):SideStats {
  const wins=trades.filter(t=>t.netR>0),losses=trades.filter(t=>t.netR<=0);
  const grossWin=wins.reduce((s,t)=>s+t.netR,0),grossLoss=-losses.reduce((s,t)=>s+t.netR,0);
  const netR=trades.reduce((s,t)=>s+t.netR,0);
  return {trades:trades.length,wins:wins.length,losses:losses.length,winRate:trades.length?Number((wins.length/trades.length*100).toFixed(2)):0,netR:Number(netR.toFixed(3)),profitFactor:grossLoss?Number((grossWin/grossLoss).toFixed(3)):grossWin?999:0,expectancyR:trades.length?Number((netR/trades.length).toFixed(4)):0};
}
export function runVideoStyleBacktest(candles:XauCandle[],cfg:BacktestConfig=DEFAULT_BACKTEST_CONFIG):BacktestReport {
  if(candles.length<cfg.startIndex+100)throw new Error("Legalább 350 M1 gyertya szükséges a megbízható indikátor-bemelegítéshez.");
  if(![cfg.stopAtr,cfg.rewardRisk,cfg.maxHoldBars,cfg.spreadPrice,cfg.slippagePrice,cfg.commissionR,cfg.startIndex].every(Number.isFinite)||cfg.stopAtr<=0||cfg.rewardRisk<=0||cfg.maxHoldBars<1||cfg.spreadPrice<0||cfg.slippagePrice<0||cfg.commissionR<0)throw new Error("Érvénytelen backtest konfiguráció.");
  for(let i=0;i<candles.length;i++){const c=candles[i];if(![c.time,c.open,c.high,c.low,c.close].every(Number.isFinite)||Math.min(c.open,c.high,c.low,c.close)<=0||c.high<Math.max(c.open,c.close,c.low)||c.low>Math.min(c.open,c.close,c.high)||(i&&c.time<=candles[i-1].time))throw new Error("Hibás vagy nem növekvő OHLC adatsor.");}
  type Open={id:string;side:Side;entryTime:number;entryIndex:number;entry:number;stop:number;target:number;atr:number;risk:number;signalId:string};
  let open:Open[]=[],closed:SimTrade[]=[],dailyLoss=0,day="",peakBasketR=0;
  for(let i=cfg.startIndex;i<candles.length-1;i++){
    const bar=candles[i],date=new Date(bar.time*1000).toISOString().slice(0,10);
    if(date!==day){day=date;dailyLoss=0;}
    const spread=bar.spread??cfg.spreadPrice;
    for(const p of open.slice()){
      const exitLong=p.side==="BUY";
      const stopHit=exitLong?bar.low<=p.stop:bar.high>=p.stop;
      const targetHit=exitLong?bar.high>=p.target:bar.low<=p.target;
      const timed=i-p.entryIndex>=cfg.maxHoldBars;
      if(stopHit||targetHit||timed){
        const reason:SimTrade["exitReason"]=stopHit?"SL":targetHit?"TP":"END";
        const raw=stopHit?p.stop:targetHit?p.target:bar.close;
        const exit=raw+(exitLong?-spread/2-cfg.slippagePrice:spread/2+cfg.slippagePrice);
        const gross=(exitLong?exit-p.entry:p.entry-exit)/(p.atr*cfg.stopAtr);
        const net=gross-cfg.commissionR;
        const t:SimTrade={id:p.id,side:p.side,entryTime:p.entryTime,exitTime:bar.time,entry:p.entry,exit,stop:p.stop,target:p.target,netR:Number(net.toFixed(4)),grossR:Number(gross.toFixed(4)),exitReason:reason};
        closed.push(t);dailyLoss+=Math.max(0,-net)*p.risk;
        open=open.filter(x=>x.id!==p.id);
      }
    }
    if(open.length){
      const basketMark=open.map(p=>{
        const mark=bar.close+(p.side==="BUY"?-spread/2-cfg.slippagePrice:spread/2+cfg.slippagePrice);
        const gross=(p.side==="BUY"?mark-p.entry:p.entry-mark)/(p.atr*cfg.stopAtr);
        return {id:p.id,direction:p.side,entryPrice:p.entry,stopLoss:p.stop,riskPercent:p.risk,signalId:p.signalId,netPnl:gross-cfg.commissionR};
      });
      const basketR=basketMark.reduce((sum,p)=>sum+p.netPnl,0);
      peakBasketR=Math.max(peakBasketR,basketR);
      const basketDecision=evaluateBasketExit({positions:basketMark,mode:cfg.policy.basketMode,basketTargetMoney:cfg.policy.basketTargetMoney,ratchetArmMoney:cfg.policy.ratchetArmMoney,ratchetGivebackMoney:cfg.policy.ratchetGivebackMoney,peakBasketPnl:peakBasketR});
      if(basketDecision.closeBasket){
        for(const p of open){
          const m=basketMark.find(x=>x.id===p.id)!;
          closed.push({id:p.id,side:p.side,entryTime:p.entryTime,exitTime:bar.time,entry:p.entry,exit:bar.close,stop:p.stop,target:p.target,netR:Number(m.netPnl.toFixed(4)),grossR:Number((m.netPnl+cfg.commissionR).toFixed(4)),exitReason:"BASKET"});\n          dailyLoss+=Math.max(0,-m.netPnl)*p.risk;
        }
        open=[]; peakBasketR=0;
      }
    }
    const sig=analyzeVideoStyleSignal(candles.slice(Math.max(0,i-249),i+1));
    if(!sig)continue;
    const next=candles[i+1],entry=next.open+(sig.side==="BUY"?1:-1)*((next.spread??cfg.spreadPrice)/2+cfg.slippagePrice);
    const signalId=`${next.time}_${sig.side}`;
    const managed:ManagedLayer[]=open.map(p=>({id:p.id,direction:p.side,entryPrice:p.entry,stopLoss:p.stop,riskPercent:p.risk,signalId:p.signalId,netPnl:0}));
    const decision=evaluateVideoStyleLayer({direction:sig.side,entryKind:"MARKET",marketPrice:next.open,atr:sig.atr,dailyLossPercent:dailyLoss,newRiskPercent:cfg.policy.maxRiskPerLayerPercent,signalId,positions:managed,config:cfg.policy});
    if(!decision.allowed)continue;
    const dist=sig.atr*cfg.stopAtr;
    open.push({id:signalId,side:sig.side,entryTime:next.time,entryIndex:i+1,entry,stop:sig.side==="BUY"?entry-dist:entry+dist,target:sig.side==="BUY"?entry+dist*cfg.rewardRisk:entry-dist*cfg.rewardRisk,atr:sig.atr,risk:cfg.policy.maxRiskPerLayerPercent,signalId});
    const basket=closed.filter(t=>t.exitTime===bar.time);
    if(basket.length) evaluateBasketExit({positions:[],mode:cfg.policy.basketMode,basketTargetMoney:cfg.policy.basketTargetMoney,ratchetArmMoney:cfg.policy.ratchetArmMoney,ratchetGivebackMoney:cfg.policy.ratchetGivebackMoney,peakBasketPnl:0});
  }
  const last=candles.at(-1)!;
  for(const p of open){const spread=last.spread??cfg.spreadPrice;const exit=last.close+(p.side==="BUY"?-spread/2-cfg.slippagePrice:spread/2+cfg.slippagePrice);const gross=(p.side==="BUY"?exit-p.entry:p.entry-exit)/(p.atr*cfg.stopAtr);closed.push({id:p.id,side:p.side,entryTime:p.entryTime,exitTime:last.time,entry:p.entry,exit,stop:p.stop,target:p.target,netR:Number((gross-cfg.commissionR).toFixed(4)),grossR:Number(gross.toFixed(4)),exitReason:"END"});}
  const buy=closed.filter(t=>t.side==="BUY"),sell=closed.filter(t=>t.side==="SELL");
  return {candles:candles.length,gaps:candles.slice(1).filter((c,i)=>c.time-candles[i].time>60).length,buy:stats(buy),sell:stats(sell),combined:stats(closed),trades:closed,assumptions:["ADX/DI + EMA20/50 + RSI14 + 3-bar breakout is an explicit approximation, not the video's source strategy.","Entry at next M1 open; BUY pays ask and SELL pays bid via half-spread plus slippage.","Exit at bid for BUY and ask for SELL; stop wins when SL and TP are both touched in one candle.","Input OHLC is treated as mid-price; spread is applied to both entry/exit quotes and intrabar stop/target checks.","Fixed spread fallback, per-side slippage, and commission in R are configurable; basket thresholds are simulated in R units, not broker cash.","Risk is capped by the paper policy; no MT5 order API is called.","Open positions are marked to market at the final candle; not treated as realized strategy performance."]};
}

export function parseXauM1Csv(source:string):XauCandle[]{
  const lines=source.replace(/^\\uFEFF/,"").trim().split(/\\r?\\n/);
  if(lines.length<351)throw new Error("A CSV-nek fejlécet és legalább 350 gyertyát kell tartalmaznia.");
  const headers=lines[0].split(",").map(x=>x.trim().toLowerCase());
  const find=(names:string[])=>{const i=headers.findIndex(h=>names.includes(h));if(i<0)throw new Error("Hiányzó CSV oszlop: "+names.join("/"));return i;};
  const ti=find(["datetime","timestamp","time","date"]),oi=find(["open"]),hi=find(["high"]),li=find(["low"]),ci=find(["close"]);
  const si=headers.findIndex(h=>["spread","spread_price"].includes(h));
  const rows:XauCandle[]=[];
  for(let n=1;n<lines.length;n++){
    if(!lines[n].trim())continue;
    const cells=lines[n].split(","),raw=(cells[ti]??"").trim();
    const parsed=/^\\d{10,13}$/.test(raw)?Number(raw):Date.parse(raw);
    if(!Number.isFinite(parsed))throw new Error("Hibás időbélyeg a CSV "+(n+1)+". sorában.");
    const time=Math.floor(parsed>1e12?parsed/1000:parsed);
    const vals=[oi,hi,li,ci].map(i=>Number(cells[i]));
    const [open,high,low,close]=vals;
    const spread=si>=0?Number(cells[si]):undefined;
    if(!vals.every(Number.isFinite)||Math.min(...vals)<=0||high<Math.max(open,close,low)||low>Math.min(open,close,high)||(spread!==undefined&&(!Number.isFinite(spread)||spread<0)))throw new Error("Hibás OHLC/spread a CSV "+(n+1)+". sorában.");
    rows.push({time,open,high,low,close,...(spread===undefined?{}:{spread})});
  }
  rows.sort((a,b)=>a.time-b.time);
  for(let i=1;i<rows.length;i++)if(rows[i].time<=rows[i-1].time)throw new Error("Ismétlődő időbélyeg a CSV-ben.");
  return rows;
}
async function main(){
  const input=process.argv[2]??"data/XAUUSD_M1.csv";
  const output=process.argv[3]??"video-style-xau-backtest.json";
  const candles=parseXauM1Csv(await readFile(input,"utf8"));
  const report=runVideoStyleBacktest(candles);
  await writeFile(output,JSON.stringify(report,null,2));
  process.stdout.write(JSON.stringify({candles:report.candles,gaps:report.gaps,buy:report.buy,sell:report.sell,combined:report.combined,assumptions:report.assumptions},null,2)+"\\n");
}
if(import.meta.main)main().catch(error=>{process.stderr.write(String(error?.stack??error)+"\\n");process.exit(1);});
