type Candle = { time:number; open:number; high:number; low:number; close:number };
type Position = { ticket?:number; symbol?:string; type?:number; entry?:number; riskPercent?:number|null; magic?:number; comment?:string };
type RiskState = { mode?:string; source?:string; balance?:number; dailyLossPercent?:number; openRiskPercent?:number|null; riskComplete?:boolean; positions?:Position[] };
type BridgeOptions = { bridgeUrl:string; bridgeToken:string; serverGatePassed:boolean };

const MAGIC = 261201;
const MAX_CANDLE_AGE_SECONDS = 180;
const MAX_DAILY_LOSS_PERCENT = 5;
let lastProcessedCandleTime = 0;

function ema(values:number[], period:number):number {
  const k=2/(period+1);
  let value=values.slice(0,period).reduce((a,b)=>a+b,0)/period;
  for(let i=period;i<values.length;i++) value=values[i]*k+value*(1-k);
  return value;
}
function rsi(values:number[]):number {
  let gains=0,losses=0;
  for(let i=1;i<=14;i++){const d=values[i]-values[i-1];if(d>=0)gains+=d;else losses-=d;}
  let avgGain=gains/14,avgLoss=losses/14;
  for(let i=15;i<values.length;i++){const d=values[i]-values[i-1];avgGain=(avgGain*13+Math.max(0,d))/14;avgLoss=(avgLoss*13+Math.max(0,-d))/14;}
  return avgLoss===0?(avgGain===0?50:100):100-100/(1+avgGain/avgLoss);
}
function analyze(candles:Candle[]) {
  if(candles.length<51)return null;
  const closes=candles.map(c=>c.close),last=candles[candles.length-1],previous=candles[candles.length-2];
  const e20=ema(closes,20),e50=ema(closes,50),r=rsi(closes);
  const ranges=candles.slice(1).map((c,i)=>Math.max(c.high-c.low,Math.abs(c.high-candles[i].close),Math.abs(c.low-candles[i].close)));
  const atr=ranges.slice(-14).reduce((a,b)=>a+b,0)/14;
  const direction=last.close>e20&&e20>e50&&r>=50&&r<=70&&last.close>previous.high?"BUY":
    last.close<e20&&e20<e50&&r>=30&&r<=50&&last.close<previous.low?"SELL":null;
  return {last,atr,direction};
}
async function bridgeGet<T>(url:string,token:string):Promise<T>{
  const response=await fetch(url,{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(12000),redirect:"error",cache:"no-store"});
  if(!response.ok)throw new Error("MT5 Bridge HTTP "+response.status);
  return await response.json() as T;
}
async function bridgePost<T>(url:string,token:string,body:Record<string,unknown>):Promise<T>{
  const response=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:"error"});
  const data=await response.json().catch(()=>({})) as T;
  if(!response.ok)throw new Error("MT5 Bridge HTTP "+response.status);
  return data;
}

/**
 * One closed-M1-candle decision. It is intentionally disabled unless the
 * deployment-level opt-in, server security gate, and Bridge opt-in all pass.
 * This rule strategy is experimental and must not be represented as profitable.
 */
export async function runAutonomousXauCycle(options:BridgeOptions) {
  if((process.env.TAMAS_XAU_AUTOTRADE_KILL_SWITCH??"").trim().toLowerCase()==="true")
    return {state:"KILLED",message:"A TAMÁS AI vészleállító aktív."};
  if((process.env.TAMAS_XAU_AUTOTRADE_ENABLED??"").trim().toLowerCase()!=="true")
    return {state:"DISABLED",message:"Az önálló XAUUSD végrehajtás szerveroldali kapcsolója ki van kapcsolva."};
  if(!options.serverGatePassed||!options.bridgeUrl||!options.bridgeToken)
    return {state:"BLOCKED",message:"A szerveroldali LIVE biztonsági kapu nem teljesült."};

  const base=options.bridgeUrl.replace(/\/$/,"");
  const [feed,risk]=await Promise.all([
    bridgeGet<{symbol?:string;closedCandlesOnly?:boolean;mode?:string;candles?:Candle[]}>(base+"/candles/XAUUSD/M1?count=120",options.bridgeToken),
    bridgeGet<RiskState>(base+"/risk-state",options.bridgeToken),
  ]);
  if(feed.symbol!=="XAUUSD"||feed.mode!=="READ_ONLY"||feed.closedCandlesOnly!==true||!Array.isArray(feed.candles))
    throw new Error("Az XAUUSD lezárt M1 gyertyaadat nem hitelesíthető.");
  if(risk.mode!=="READ_ONLY"||risk.source!=="MT5_ACCOUNT_AND_HISTORY"||risk.riskComplete!==true||
     !Number.isFinite(risk.balance)||Number(risk.balance)<=0||
     !Number.isFinite(risk.dailyLossPercent)||!Number.isFinite(risk.openRiskPercent))
    throw new Error("Az MT5 hitelesített kockázati állapota hiányos.");
  if(Number(risk.dailyLossPercent)>=MAX_DAILY_LOSS_PERCENT)
    return {state:"DAILY_STOP",message:"Az 5%-os napi veszteséglimit elérve; új belépés tiltva."};

  const candles=[...feed.candles].sort((a,b)=>a.time-b.time);
  if(candles.length<51||candles.some(c=>![c.time,c.open,c.high,c.low,c.close].every(Number.isFinite)))
    throw new Error("Kevés vagy hibás XAUUSD M1 gyertya érkezett.");
  for(let i=1;i<candles.length;i++)if(candles[i].time<=candles[i-1].time)throw new Error("Ismétlődő M1 gyertya-időbélyeg.");
  const analysis=analyze(candles);
  if(!analysis||!Number.isFinite(analysis.atr)||analysis.atr<=0)throw new Error("Az indikátorok nem számíthatók.");
  const now=Math.floor(Date.now()/1000);
  if(now-analysis.last.time<0||now-analysis.last.time>MAX_CANDLE_AGE_SECONDS)
    return {state:"STALE_MARKET",message:"Az utolsó lezárt XAUUSD M1 gyertya elavult; nincs kereskedés."};
  if(analysis.last.time<=lastProcessedCandleTime)return {state:"ALREADY_PROCESSED",candleTime:analysis.last.time};
  lastProcessedCandleTime=analysis.last.time;

  const xauPositions=(risk.positions??[]).filter(p=>(p.symbol??"").toUpperCase()==="XAUUSD");
  const managed=xauPositions.filter(p=>Number(p.magic)===MAGIC&&(p.comment??"").startsWith("TAMAS:"));
  const manual=xauPositions.filter(p=>!managed.includes(p));
  if(managed.length>1)return {state:"POSITION_CONFLICT",message:"Több TAMÁS AI XAUUSD pozíció található; automatikus új művelet leállítva."};

  if(managed.length===1){
    const p=managed[0];
    const currentDirection=p.type===0?"BUY":"SELL";
    if(analysis.direction&&analysis.direction!==currentDirection){
      const closed=await bridgePost<{executed?:boolean;mode?:string;retcode?:number;ticket?:number}>(
        base+"/orders/close",options.bridgeToken,{symbol:"XAUUSD",positionId:String(p.ticket??"")}
      );
      if(closed.executed!==true||closed.mode!=="LIVE"||closed.retcode!==10009)
        throw new Error("Az ellenkező jelzésre indított zárást a Bridge nem igazolta.");
      return {state:"POSITION_CLOSED",ticket:p.ticket,direction:currentDirection,reason:"Ellenkező irányú lezárt M1 jelzés."};
    }
    return {state:"POSITION_HELD",ticket:p.ticket,direction:currentDirection,signal:analysis.direction??"WAIT"};
  }
  if(manual.length>0)return {state:"MANUAL_POSITION_PRESENT",message:"Kézi XAUUSD pozíció van nyitva; a TAMÁS AI nem nyúl hozzá és nem nyit mellé."};
  if(!analysis.direction)return {state:"NO_SIGNAL",candleTime:analysis.last.time,message:"Nincs teljesülő BUY/SELL jelzés."};

  const distance=analysis.atr*1.5;
  const stopLoss=analysis.direction==="BUY"?analysis.last.close-distance:analysis.last.close+distance;
  const takeProfit=analysis.direction==="BUY"?analysis.last.close+distance*2:analysis.last.close-distance*2;
  const signalId=("M1_"+analysis.last.time+"_"+analysis.direction).slice(0,48);
  const opened=await bridgePost<{executed?:boolean;mode?:string;retcode?:number;ticket?:number;deal?:number;volume?:number;riskPercent?:number}>(
    base+"/orders/open",options.bridgeToken,{
      symbol:"XAUUSD",direction:analysis.direction,stopLoss,takeProfit,
      riskPercent:1,signalId,rationale:"EMA20/EMA50 + RSI14 + előző lezárt M1 gyertya kitörése; ATR14 alapú SL."
    }
  );
  if(opened.executed!==true||opened.mode!=="LIVE"||opened.retcode!==10009||!Number.isFinite(opened.ticket)||Number(opened.ticket)<=0)
    throw new Error("A Bridge nem adott teljes LIVE megbízás-visszaigazolást.");
  return {state:"POSITION_OPENED",direction:analysis.direction,ticket:opened.ticket,volume:opened.volume,riskPercent:opened.riskPercent,signalId};
}
