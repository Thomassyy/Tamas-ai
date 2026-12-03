import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, resolve } from "node:path";

type Bar={time:number;open:number;high:number;low:number;close:number};
type Side="BUY"|"SELL";
type Trade={side:Side;entryTime:string;exitTime:string;entry:number;exit:number;net:number;reason:"SL"|"TP"|"TIME"};
type Stats={trades:number;wins:number;losses:number;winRatePct:number;netUsdPerOz:number;profitFactor:number;expectancy:number};
type Config={lookback:number;wickRatio:number;rsiBuy:number;rsiSell:number;closeLoc:number;rr:number;bufferAtr:number;maxHold:number};

function readCsv(path:string):Bar[]{
 const lines=readFileSync(path,"utf8").replace(/^\uFEFF/,"").trim().split(/\r?\n/);
 const delim=lines[0].includes(";")?";":",",h=lines[0].toLowerCase().split(delim).map(x=>x.trim().replace(/^"|"$/g,""));
 const col=(...n:string[])=>h.findIndex(x=>n.includes(x));
 const ti=col("timestamp","time","date","datetime","ts"),oi=col("open","o"),hi=col("high","h"),li=col("low","l"),ci=col("close","c");
 if([ti,oi,hi,li,ci].some(x=>x<0))throw Error("Unsupported CSV header: "+h.join(","));
 return lines.slice(1).map(line=>{const x=line.split(delim).map(v=>v.trim().replace(/^"|"$/g,""));const n=Number(x[ti]);const time=x[ti]&&Number.isFinite(n)?(n>1e10?n:n*1000):Date.parse(x[ti]);return {time,open:Number(x[oi]),high:Number(x[hi]),low:Number(x[li]),close:Number(x[ci])};})
 .filter(b=>[b.time,b.open,b.high,b.low,b.close].every(Number.isFinite)&&b.low>0&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)).sort((a,b)=>a.time-b.time);
}
function indicators(b:Bar[]){
 const atr:number[]=Array(b.length).fill(0),rsi:number[]=Array(b.length).fill(50);
 for(let i=14;i<b.length;i++){
  let tr=0,g=0,l=0;
  for(let j=i-13;j<=i;j++){tr+=Math.max(b[j].high-b[j].low,Math.abs(b[j].high-b[j-1].close),Math.abs(b[j].low-b[j-1].close));const d=b[j].close-b[j-1].close;if(d>0)g+=d;else l-=d;}
  atr[i]=tr/14;rsi[i]=l===0?(g===0?50:100):100-100/(1+g/l);
 }
 return {atr,rsi};
}
function stats(ts:Trade[]):Stats{
 const wins=ts.filter(t=>t.net>0),loss=ts.filter(t=>t.net<=0),grossWin=wins.reduce((s,t)=>s+t.net,0),grossLoss=Math.abs(loss.reduce((s,t)=>s+t.net,0)),net=ts.reduce((s,t)=>s+t.net,0);
 return {trades:ts.length,wins:wins.length,losses:loss.length,winRatePct:ts.length?Number((wins.length/ts.length*100).toFixed(2)):0,netUsdPerOz:Number(net.toFixed(2)),profitFactor:grossLoss?Number((grossWin/grossLoss).toFixed(3)):grossWin?99:0,expectancy:ts.length?Number((net/ts.length).toFixed(4)):0};
}
function simulate(bid:Bar[],ask:Map<number,Bar>,ind:ReturnType<typeof indicators>,start:number,end:number,cfg:Config,side:Side,slip:number):Trade[]{
 const out:Trade[]=[];let i=Math.max(start,cfg.lookback+20);
 while(i<end-2){
  const s=i-1,bar=bid[s],a=ind.atr[s],r=ind.rsi[s];if(!a||!Number.isFinite(r)){i++;continue;}
  const prior=bid.slice(s-cfg.lookback,s);if(prior.length!==cfg.lookback){i++;continue;}
  const lo=Math.min(...prior.map(x=>x.low)),hi=Math.max(...prior.map(x=>x.high)),range=bar.high-bar.low,body=Math.max(Math.abs(bar.close-bar.open),a*.03);
  const lower=Math.min(bar.open,bar.close)-bar.low,upper=bar.high-Math.max(bar.open,bar.close),loc=range?(bar.close-bar.low)/range:.5;
  const buy=bar.low<lo-a*.03&&bar.close>lo&&bar.close>bar.open&&lower/body>=cfg.wickRatio&&loc>=cfg.closeLoc&&r<=cfg.rsiBuy;
  const sell=bar.high>hi+a*.03&&bar.close<hi&&bar.close<bar.open&&upper/body>=cfg.wickRatio&&loc<=1-cfg.closeLoc&&r>=cfg.rsiSell;
  if((side==="BUY"&&!buy)||(side==="SELL"&&!sell)){i++;continue;}
  const entryBar=bid[i],q=ask.get(entryBar.time);if(!q){i++;continue;}
  const entry=side==="BUY"?q.open:entryBar.open;
  const rawStop=side==="BUY"?bar.low-a*cfg.bufferAtr:bar.high+a*cfg.bufferAtr;
  const risk=side==="BUY"?entry-rawStop:rawStop-entry;
  if(risk<a*.35||risk>a*2.0){i++;continue;}
  const stop=rawStop,target=side==="BUY"?entry+risk*cfg.rr:entry-risk*cfg.rr;
  const last=Math.min(end-1,i+cfg.maxHold);let exit=0,reason:Trade["reason"]="TIME",exitI=last;
  for(let j=i+1;j<=last;j++){
   const x=bid[j],ax=ask.get(x.time);if(!ax)continue;
   const hitSL=side==="BUY"?x.low<=stop:ax.high>=stop,hitTP=side==="BUY"?x.high>=target:ax.low<=target;
   if(hitSL||hitTP){exitI=j;reason=hitSL?"SL":"TP";exit=hitSL?stop:target;break;}
  }
  const lastBid=bid[exitI],lastAsk=ask.get(lastBid.time);if(!lastAsk){i++;continue;}
  if(reason==="TIME")exit=side==="BUY"?lastBid.close:lastAsk.close;
  const gross=side==="BUY"?exit-entry:entry-exit,net=gross-2*slip;
  out.push({side,entryTime:new Date(entryBar.time).toISOString(),exitTime:new Date(lastBid.time).toISOString(),entry:Number(entry.toFixed(3)),exit:Number(exit.toFixed(3)),net:Number(net.toFixed(3)),reason});
  i=exitI+1;
 }
 return out;
}
function main(){
 const bidPath=process.argv[2]??"download/xauusd-m1-bid.csv",askPath=process.argv[3]??"download/xauusd-m1-ask.csv";
 const bid=readCsv(resolve(bidPath)),askRows=readCsv(resolve(askPath)),ask=new Map(askRows.map(x=>[x.time,x]));
 const bars=bid.filter(x=>ask.has(x.time));if(bars.length<10000)throw Error("Not enough aligned M1 data: "+bars.length);
 const split=Math.floor(bars.length*.7),ind=indicators(bars),slip=Number(process.env.XAUUSD_SLIPPAGE_PER_SIDE??.05);
 const grid:Config[]=[];
 for(const lookback of [10,20,30])for(const wickRatio of [1.5,2])for(const rsiBuy of [35,40,45])for(const rsiSell of [55,60,65])for(const closeLoc of [.6,.7])for(const rr of [.35,.5,.65])for(const bufferAtr of [.05,.15])for(const maxHold of [10,20])grid.push({lookback,wickRatio,rsiBuy,rsiSell,closeLoc,rr,bufferAtr,maxHold});
 const selected:Record<Side,{config:Config;train:Stats;holdout:Stats;trainTrades:Trade[];holdoutTrades:Trade[];score:number}>={} as any;
 for(const side of ["BUY","SELL"] as Side[]){
  let best:any=null;
  for(const cfg of grid){
   const t=simulate(bars,ask,ind,250,split,cfg,side,slip),s=stats(t);if(s.trades<30)continue;
   const score=s.netUsdPerOz>0&&s.profitFactor>1?s.winRatePct+Math.min(s.profitFactor,3)*8+s.expectancy*3:s.winRatePct-100+Math.min(s.profitFactor,1)*2;
   if(!best||score>best.score)best={config:cfg,train:s,trainTrades:t,score};
  }
  if(!best)throw Error("No train configuration with at least 30 "+side+" trades.");
  const holdoutTrades=simulate(bars,ask,ind,split,bars.length,best.config,side,slip),holdout=stats(holdoutTrades);
  selected[side]={...best,holdout,holdoutTrades};
 }
 const targetMet=(["BUY","SELL"] as Side[]).every(side=>selected[side].holdout.trades>=20&&selected[side].holdout.winRatePct>=75&&selected[side].holdout.netUsdPerOz>0&&selected[side].holdout.profitFactor>1);
 const report={instrument:"XAUUSD",timeframe:"M1",source:"Dukascopy bid/ask",candles:bars.length,split:{train:split,holdout:bars.length-split},strategy:"Liquidity sweep + close back inside prior range + rejection wick + RSI exhaustion; side-specific parameters; entry next M1 open; sweep-extreme stop; RR target or max-hold exit; conservative stop-first intrabar handling.",gridCandidates:grid.length,slippagePerSideUsd:slip,spreadIncluded:true,commissionUsdPerTrade:0,selected:{BUY:{config:selected.BUY.config,train:selected.BUY.train,holdout:selected.BUY.holdout},SELL:{config:selected.SELL.config,train:selected.SELL.train,holdout:selected.SELL.holdout}},targetMet,warning:"Training-selected parameters only; holdout is untouched until final evaluation. Dukascopy is not the broker feed. Slippage is an assumption; commissions set to zero unless configured."};
 mkdirSync("backtest-results",{recursive:true});
 writeFileSync("backtest-results/liquidity-sweep-report.json",JSON.stringify(report,null,2));
 const all=[...selected.BUY.trainTrades,...selected.BUY.holdoutTrades,...selected.SELL.trainTrades,...selected.SELL.holdoutTrades];
 writeFileSync("backtest-results/liquidity-sweep-trades.csv",["side,entryTime,entry,exitTime,exit,net,reason",...all.map(t=>[t.side,t.entryTime,t.entry,t.exitTime,t.exit,t.net,t.reason].join(","))].join("\n"));
 console.log(JSON.stringify(report,null,2));
}
main();
