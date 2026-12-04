import { evaluateLiveXauLayer } from "./liveLayerPolicy";

type Candle = { time:number; open:number; high:number; low:number; close:number };
type Position = { ticket?:number; symbol?:string; type?:number; entry?:number; riskPercent?:number|null; magic?:number; comment?:string };
type RiskState = {
  mode?:string; source?:string; balance?:number; dailyLossPercent?:number;
  openRiskPercent?:number|null; riskComplete?:boolean;
  positions?:Position[]; pendingOrders?:Position[];
};
type BridgeOptions = { bridgeUrl:string; bridgeToken:string; serverGatePassed:boolean };

const MAGIC = 261201;
const MAX_CANDLE_AGE_SECONDS = 180;
const MAX_DAILY_LOSS_PERCENT = 5;
const MAX_XAU_EXPOSURE = 5;
const MAX_TOTAL_RISK_PERCENT = 5;
const RISK_PER_LAYER_PERCENT = 1;
let lastProcessedCandleTime = 0;
let cycleInFlight = false;

function completeCandle<T>(candleTime:number, result:T):T {
  lastProcessedCandleTime = Math.max(lastProcessedCandleTime, candleTime);
  return result;
}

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
  const response=await fetch(url,{
    headers:{Authorization:"Bearer "+token,Accept:"application/json","ngrok-skip-browser-warning":"true"},
    signal:AbortSignal.timeout(15000),redirect:"follow",cache:"no-store",
  });
  const contentType=response.headers.get("content-type")??"";
  if(!response.ok){
    const detail=(await response.text().catch(()=>"")).replace(/\\s+/g," ").slice(0,240);
    throw new Error("MT5 Bridge HTTP "+response.status+(detail?" ("+detail+")":""));
  }
  if(!contentType.toLowerCase().includes("application/json")){
    const detail=(await response.text().catch(()=>"")).replace(/\\s+/g," ").slice(0,160);
    throw new Error("MT5 Bridge nem JSON választ adott"+(detail?": "+detail:""));
  }
  return await response.json() as T;
}
async function bridgePost<T>(url:string,token:string,body:Record<string,unknown>):Promise<T>{
  const response=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(15000),redirect:"error"});
  const raw=await response.text().catch(()=>"");
  let data:unknown={};
  try { data=raw ? JSON.parse(raw) : {}; } catch { data={detail:raw.slice(0,240)}; }
  if(!response.ok) {
    const detail=(data && typeof data==="object" && "detail" in data ? String((data as {detail:unknown}).detail) : raw).replace(/\\s+/g," ").slice(0,240);
    throw new Error("MT5 Bridge HTTP "+response.status+(detail?" ("+detail+")":""));
  }
  return data as T;
}

/**
 * One closed-M1-candle decision. Layering is evaluated here, but live execution
 * still requires the deployment opt-in, server security gate, and Windows
 * Bridge opt-in. The strategy is experimental and not represented as profitable.
 */
async function runAutonomousXauCycleInternal(options:BridgeOptions) {
  if((process.env.TAMAS_XAU_AUTOTRADE_KILL_SWITCH??"").trim().toLowerCase()==="true")
    return {state:"KILLED",message:"A TAMÁS AI vészleállító aktív."};
  if((process.env.TAMAS_XAU_AUTOTRADE_ENABLED??"").trim().toLowerCase()!=="true")
    return {state:"DISABLED",message:"Az önálló XAUUSD végrehajtás szerveroldali kapcsolója ki van kapcsolva."};
  if(!options.serverGatePassed||!options.bridgeUrl||!options.bridgeToken)
    return {state:"BLOCKED",message:"A szerveroldali LIVE biztonsági kapu nem teljesült."};

  const base=options.bridgeUrl.replace(/\/$/,"");

  // Preflight the Windows Bridge before requesting market data or evaluating a
  // live signal. This prevents repeated HTTP 423 order attempts when the local
  // Bridge has not explicitly enabled guarded execution or MT5 is not trade-ready.
  const health=await bridgeGet<{
    ok?:boolean; liveExecutionEnabled?:boolean; liveExecutionBlockers?:string[];
    accountReal?:boolean; terminal_connected?:boolean;
    terminal?:{connected?:boolean;trade_allowed?:boolean};
  }>(base+"/health",options.bridgeToken);
  const blockers:string[]=[];
  if(health.ok!==true) blockers.push("BRIDGE_UNHEALTHY");
  if(health.liveExecutionEnabled!==true) blockers.push(...(health.liveExecutionBlockers?.length
    ? health.liveExecutionBlockers : ["BRIDGE_LIVE_EXECUTION_DISABLED"]));
  if(health.accountReal!==true) blockers.push("MT5_ACCOUNT_NOT_REAL");
  if(health.terminal_connected!==true && health.terminal?.connected!==true) blockers.push("MT5_TERMINAL_DISCONNECTED");
  if(health.terminal?.trade_allowed!==true) blockers.push("MT5_TERMINAL_TRADING_NOT_ALLOWED");
  if(blockers.length) return {
    state:"BRIDGE_NOT_READY",
    message:"Az éles végrehajtás előellenőrzése nem teljesült; a rendszer nem küldött megbízást.",
    blockers:[...new Set(blockers)],
  };

  const [feed,risk]=await Promise.all([
    bridgeGet<{symbol?:string;closedCandlesOnly?:boolean;mode?:string;candles?:Candle[]}>(base+"/candles/XAUUSD/M1?count=120",options.bridgeToken),
    bridgeGet<RiskState>(base+"/risk-state",options.bridgeToken),
  ]);
  if(feed.symbol!=="XAUUSD"||feed.mode!=="READ_ONLY"||feed.closedCandlesOnly!==true||!Array.isArray(feed.candles))
    throw new Error("Az XAUUSD lezárt M1 gyertyaadat nem hitelesíthető.");
  const riskProblems:string[]=[];
  if(risk.mode!=="READ_ONLY") riskProblems.push("mode");
  if(risk.source!=="MT5_ACCOUNT_AND_HISTORY") riskProblems.push("source");
  if(risk.riskComplete!==true) riskProblems.push("riskComplete=false");
  if(!Number.isFinite(risk.balance)||Number(risk.balance)<=0) riskProblems.push("balance");
  if(!Number.isFinite(risk.dailyLossPercent)) riskProblems.push("dailyLossPercent");
  if(!Number.isFinite(risk.openRiskPercent)) riskProblems.push("openRiskPercent");
  if(!Array.isArray(risk.positions)) riskProblems.push("positions");
  if(!Array.isArray(risk.pendingOrders)) riskProblems.push("pendingOrders");
  if(riskProblems.length) throw new Error("Az MT5 hitelesített kockázati állapota hiányos: "+riskProblems.join(", ")+". Új ügylet biztonsági okból tiltva.");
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
  const complete = <T>(result:T):T => completeCandle(analysis.last.time, result);

  const xauPositions=(risk.positions ?? []).filter(p=>(p.symbol??"").toUpperCase()==="XAUUSD");
  const xauPending=(risk.pendingOrders ?? []).filter(p=>(p.symbol??"").toUpperCase()==="XAUUSD");
  if(xauPending.length>0)
    return complete({state:"PENDING_ORDER_PRESENT",message:"Már van XAUUSD függő megbízás; új TAMÁS AI belépés tiltva."});
  if(xauPositions.length>=MAX_XAU_EXPOSURE)
    return complete({state:"MAX_XAU_EXPOSURE",message:"Elérte az 5 XAUUSD pozícióra beállított korlátot."});

  const managed=xauPositions.filter(p=>Number(p.magic)===MAGIC&&(p.comment??"").startsWith("TAMAS:"));
  const manual=xauPositions.filter(p=>!managed.includes(p));
  if(manual.length>0)
    return complete({state:"MANUAL_POSITION_PRESENT",message:"Kézi vagy más rendszer által nyitott XAUUSD pozíció van; a TAMÁS AI nem nyúl hozzá és nem nyit mellé."});

  let currentDirection:"BUY"|"SELL"|null=null;
  if(managed.length>0) {
    const directions=managed.map(p=>p.type===0?"BUY":p.type===1?"SELL":null);
    if(directions.some(d=>d===null)||directions.some(d=>d!==directions[0]))
      return complete({state:"POSITION_CONFLICT",message:"A TAMÁS AI pozíciók iránya vagy típusa ellentmondásos; új művelet tiltva."});
    currentDirection=directions[0] as "BUY"|"SELL";

    if(analysis.direction&&analysis.direction!==currentDirection) {
      if(managed.length>1)
        return complete({state:"DIRECTION_CONFLICT",message:"Az új jelzés ellentétes a többrétegű pozíciókkal; automatikus zárás helyett biztonsági blokkolás."});
      const p=managed[0];
      lastProcessedCandleTime = Math.max(lastProcessedCandleTime, analysis.last.time);
      const closed=await bridgePost<{executed?:boolean;mode?:string;retcode?:number;ticket?:number}>(
        base+"/orders/close",options.bridgeToken,{symbol:"XAUUSD",positionId:String(p.ticket??"")}
      );
      if(closed.executed!==true||closed.mode!=="LIVE"||closed.retcode!==10009)
        throw new Error("Az ellenkező jelzésre indított zárást a Bridge nem igazolta.");
      return complete({state:"POSITION_CLOSED",ticket:p.ticket,direction:currentDirection,reason:"Ellenkező irányú lezárt M1 jelzés."});
    }
  }

  if(!analysis.direction) {
    return complete(managed.length
      ? {state:"POSITION_HELD",ticket:managed[0].ticket,direction:currentDirection,signal:"WAIT",openLayers:managed.length}
      : {state:"NO_SIGNAL",candleTime:analysis.last.time,message:"Nincs teljesülő BUY/SELL jelzés."});
  }

  const layerPositions=managed.map(p=>({
    direction:(p.type===0?"BUY":"SELL") as "BUY"|"SELL",
    entryPrice:Number(p.entry),
    riskPercent:Number(p.riskPercent),
  }));
  const layerDecision=evaluateLiveXauLayer({
    direction:analysis.direction as "BUY"|"SELL",
    price:analysis.last.close,
    atr:analysis.atr,
    managedPositions:layerPositions,
    accountOpenRiskPercent:Number(risk.openRiskPercent),
    maxPositions:MAX_XAU_EXPOSURE,
    maxTotalRiskPercent:MAX_TOTAL_RISK_PERCENT,
    riskPerTradePercent:RISK_PER_LAYER_PERCENT,
  });
  if(!layerDecision.allowed)
    return complete({state:"LAYER_BLOCKED",reason:layerDecision.reason,openLayers:managed.length,layerDecision});

  // Structure-aware stop: anchor beyond the recent five closed M1 bars,
  // with an ATR buffer. Reject unusually wide/tight structures rather than
  // forcing a trade or silently increasing risk.
  const structureBars=candles.slice(-6,-1);
  const structureLow=Math.min(...structureBars.map(c=>c.low));
  const structureHigh=Math.max(...structureBars.map(c=>c.high));
  const stopBuffer=analysis.atr*0.10;
  const stopLoss=analysis.direction==="BUY"
    ? structureLow-stopBuffer
    : structureHigh+stopBuffer;
  const distance=analysis.direction==="BUY"
    ? analysis.last.close-stopLoss
    : stopLoss-analysis.last.close;
  if(!Number.isFinite(distance)||distance<analysis.atr*0.5||distance>analysis.atr*1.2) {
    return complete({state:"STOP_STRUCTURE_REJECTED",message:"A legutóbbi M1 árszerkezethez képest az SL túl szűk vagy túl széles; belépés kihagyva.",stopDistanceAtr:Number((distance/analysis.atr).toFixed(2))});
  }
  const takeProfit=analysis.direction==="BUY"
    ? analysis.last.close+distance*2.5
    : analysis.last.close-distance*2.5;
  const signalId=("M1_"+analysis.last.time+"_"+analysis.direction+"_L"+layerDecision.layerNumber).slice(0,48);
  // Mark before the non-idempotent execution request: if its response is lost,
  // this process must not blindly send the same order again on this candle.
  lastProcessedCandleTime = Math.max(lastProcessedCandleTime, analysis.last.time);
  const opened=await bridgePost<{executed?:boolean;mode?:string;retcode?:number;ticket?:number;deal?:number;volume?:number;riskPercent?:number}>(
    base+"/orders/open",options.bridgeToken,{
      symbol:"XAUUSD",direction:analysis.direction,stopLoss,takeProfit,
      riskPercent:RISK_PER_LAYER_PERCENT,signalId,
      rationale:"EMA20/EMA50 + RSI14 + előző lezárt M1 gyertya kitörése; ATR14 SL; "+layerDecision.layerNumber+". lépcső, legalább 1 ATR távolság."
    }
  );
  if(opened.executed!==true||opened.mode!=="LIVE"||opened.retcode!==10009||!Number.isFinite(opened.ticket)||Number(opened.ticket)<=0)
    throw new Error("A Bridge nem adott teljes LIVE megbízás-visszaigazolást.");
  return complete({
    state:layerDecision.layerNumber===1?"POSITION_OPENED":"LAYER_OPENED",
    layerNumber:layerDecision.layerNumber,
    openLayersBefore:managed.length,
    direction:analysis.direction,ticket:opened.ticket,volume:opened.volume,
    riskPercent:opened.riskPercent,signalId,layerDecision,
  });
}


/** Prevent overlapping 60-second scheduler ticks from evaluating the same candle concurrently. */
export async function runAutonomousXauCycle(options:BridgeOptions) {
  if (cycleInFlight) return {state:"CYCLE_IN_PROGRESS",message:"Az előző XAUUSD ciklus még fut; párhuzamos végrehajtás tiltva."};
  cycleInFlight = true;
  try {
    return await runAutonomousXauCycleInternal(options);
  } finally {
    cycleInFlight = false;
  }
}
