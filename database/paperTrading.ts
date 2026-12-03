import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { evaluatePaperLayerEntry, selectPaperEntryDirection } from "../paperLayerPolicy";

type Candle = { time:number; open:number; high:number; low:number; close:number };
const ownerId = "owner";
const strategyVersion = "xau-m1-ema20-ema50-rsi14-atr14-adx-breakout-paper-v4";
let pool:Pool|undefined;
function database():Pool {
  if(!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
  if(!pool) pool=new Pool({connectionString:process.env.DATABASE_URL,
    ssl:process.env.NODE_ENV==="production"?{rejectUnauthorized:false}:undefined,max:2,connectionTimeoutMillis:8000});
  return pool;
}
function ema(v:number[],p:number):number {
  const k=2/(p+1); let x=v.slice(0,p).reduce((a,b)=>a+b,0)/p;
  for(let i=p;i<v.length;i++) x=v[i]*k+x*(1-k);
  return x;
}
function rsi(v:number[]):number {
  let g=0,l=0; for(let i=1;i<=14;i++){const d=v[i]-v[i-1];if(d>=0)g+=d;else l-=d;}
  let ag=g/14,al=l/14;
  for(let i=15;i<v.length;i++){const d=v[i]-v[i-1];ag=(ag*13+Math.max(0,d))/14;al=(al*13+Math.max(0,-d))/14;}
  return al===0?(ag===0?50:100):100-100/(1+ag/al);
}
function analyze(c:Candle[]) {
  if(c.length<80)return null;
  const v=c.map(x=>x.close),last=c[c.length-1];
  const e20=ema(v,20),e50=ema(v,50),r=rsi(v);
  const ranges=c.slice(1).map((x,i)=>Math.max(x.high-x.low,Math.abs(x.high-c[i].close),Math.abs(x.low-c[i].close)));
  const a=ranges.slice(-14).reduce((x,y)=>x+y,0)/14;
  if(!Number.isFinite(a)||a<=0)return null;

  // Wilder-style directional movement / ADX. Require a directional market,
  // rather than taking every EMA crossover or one-candle spike.
  const trs:number[]=[],plusDm:number[]=[],minusDm:number[]=[];
  for(let i=1;i<c.length;i++){
    const up=c[i].high-c[i-1].high,down=c[i-1].low-c[i].low;
    trs.push(Math.max(c[i].high-c[i].low,Math.abs(c[i].high-c[i-1].close),Math.abs(c[i].low-c[i-1].close)));
    plusDm.push(up>down&&up>0?up:0);
    minusDm.push(down>up&&down>0?down:0);
  }
  const period=14;
  let trSum=trs.slice(0,period).reduce((x,y)=>x+y,0);
  let plusSum=plusDm.slice(0,period).reduce((x,y)=>x+y,0);
  let minusSum=minusDm.slice(0,period).reduce((x,y)=>x+y,0);
  const dx:number[]=[];
  const pushDx=()=>{
    const p=trSum>0?100*plusSum/trSum:0,m=trSum>0?100*minusSum/trSum:0;
    dx.push(p+m>0?100*Math.abs(p-m)/(p+m):0);
  };
  pushDx();
  for(let i=period;i<trs.length;i++){
    trSum=trSum-trSum/period+trs[i];
    plusSum=plusSum-plusSum/period+plusDm[i];
    minusSum=minusSum-minusSum/period+minusDm[i];
    pushDx();
  }
  if(dx.length<period)return null;
  let adx=dx.slice(0,period).reduce((x,y)=>x+y,0)/period;
  for(let i=period;i<dx.length;i++)adx=(adx*(period-1)+dx[i])/period;

  const prior=c.slice(-4,-1);
  const priorHigh=Math.max(...prior.map(x=>x.high));
  const priorLow=Math.min(...prior.map(x=>x.low));
  const candleRange=last.high-last.low;
  const body=Math.abs(last.close-last.open);
  const closeLocation=candleRange>0?(last.close-last.low)/candleRange:0.5;
  const priorE20=ema(v.slice(0,-5),20);
  const emaSlope=e20-priorE20;
  const validCandle=body>=a*0.25&&body<=a*1.5&&candleRange>0;
  const buy=last.close>e20&&e20>e50&&emaSlope>0&&r>=52&&r<=68&&adx>=18&&
    last.close>priorHigh&&validCandle&&closeLocation>=0.65;
  const sell=last.close<e20&&e20<e50&&emaSlope<0&&r>=32&&r<=48&&adx>=18&&
    last.close<priorLow&&validCandle&&closeLocation<=0.35;
  const direction=buy?"BUY":sell?"SELL":null;
  return {last,e20,e50,r,a,adx,emaSlope,direction};
}
export async function runPaperTradingCycle(candles:Candle[]) {
  if(!Array.isArray(candles)||candles.length<80||candles.some(x=>![x.time,x.open,x.high,x.low,x.close].every(Number.isFinite)))
    throw new Error("Paper trading stopped: at least 80 valid M1 candles are required.");
  const c=[...candles].sort((a,b)=>a.time-b.time);
  for(let i=1;i<c.length;i++)if(c[i].time<=c[i-1].time)throw new Error("Paper trading stopped: duplicate candle timestamps.");
  const a=analyze(c);if(!a||a.a<=0)throw new Error("Paper trading stopped: indicators unavailable.");
  const paperDirection=selectPaperEntryDirection(a.direction);
  const client=await database().connect();
  try {
    await client.query("BEGIN");
    // Serialize paper cycles across server instances, not just within one process.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [ownerId]);
    // Idempotent runtime migration: older Render databases may not yet have
    // the paper-learning tables even when the application itself is deployed.
    await client.query(`
      CREATE TABLE IF NOT EXISTS paper_trades (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES app_users(owner_id) ON DELETE CASCADE,
        signal_id TEXT NOT NULL,
        symbol TEXT NOT NULL CHECK (symbol = 'XAUUSD'),
        direction TEXT NOT NULL CHECK (direction IN ('BUY', 'SELL')),
        status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
        entry_time TIMESTAMPTZ NOT NULL,
        entry_price NUMERIC NOT NULL,
        stop_loss NUMERIC NOT NULL,
        take_profit NUMERIC NOT NULL,
        risk_percent NUMERIC NOT NULL CHECK (risk_percent > 0 AND risk_percent <= 5),
        estimated_lots NUMERIC,
        ema20 NUMERIC NOT NULL,
        ema50 NUMERIC NOT NULL,
        rsi14 NUMERIC NOT NULL,
        atr14 NUMERIC NOT NULL,
        confidence NUMERIC NOT NULL DEFAULT 0,
        strategy_version TEXT NOT NULL,
        exit_time TIMESTAMPTZ,
        exit_price NUMERIC,
        outcome TEXT CHECK (outcome IN ('SL', 'TP', 'TIME')),
        r_multiple NUMERIC,
        ambiguous_bar BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(owner_id, signal_id)
      );
      CREATE INDEX IF NOT EXISTS paper_trades_owner_status_idx
        ON paper_trades(owner_id, status, entry_time DESC);
      CREATE TABLE IF NOT EXISTS paper_learning_state (
        owner_id TEXT PRIMARY KEY REFERENCES app_users(owner_id) ON DELETE CASCADE,
        closed_count INTEGER NOT NULL DEFAULT 0,
        win_count INTEGER NOT NULL DEFAULT 0,
        loss_count INTEGER NOT NULL DEFAULT 0,
        cumulative_r NUMERIC NOT NULL DEFAULT 0,
        confidence_adjustment NUMERIC NOT NULL DEFAULT 0,
        last_learning_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS paper_learning_audit (
        id BIGSERIAL PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES app_users(owner_id) ON DELETE CASCADE,
        event_type TEXT NOT NULL,
        event_data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS paper_learning_audit_owner_created_idx
        ON paper_learning_audit(owner_id, created_at DESC);
    `);
    // Upgrade existing Render databases with separate parameter-free DDL statements.
    const outcomeConstraint = await client.query(
      "SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='paper_trades'::regclass AND conname='paper_trades_outcome_check'"
    );
    const hasTimeOutcome = outcomeConstraint.rows.length > 0 &&
      String(outcomeConstraint.rows[0].definition ?? "").includes("TIME");
    if (outcomeConstraint.rows.length > 0 && !hasTimeOutcome) {
      await client.query("ALTER TABLE paper_trades DROP CONSTRAINT paper_trades_outcome_check");
    }
    if (!hasTimeOutcome) {
      await client.query("ALTER TABLE paper_trades ADD CONSTRAINT paper_trades_outcome_check CHECK (outcome IN ('SL','TP','TIME'))");
    }
    await client.query("INSERT INTO app_users(owner_id) VALUES($1) ON CONFLICT DO NOTHING",[ownerId]);
    const opened=await client.query("SELECT * FROM paper_trades WHERE owner_id=$1 AND status='OPEN' AND strategy_version=$2 FOR UPDATE",[ownerId,strategyVersion]);
    const closedIds:string[]=[];
    for(const t of opened.rows) {
      const after=c.filter(x=>x.time>Math.floor(new Date(t.entry_time).getTime()/1000));
      for(let afterIndex=0;afterIndex<after.length;afterIndex++) {
        const bar=after[afterIndex];
        const sl=t.direction==="BUY"?bar.low<=Number(t.stop_loss):bar.high>=Number(t.stop_loss);
        const tp=t.direction==="BUY"?bar.high>=Number(t.take_profit):bar.low<=Number(t.take_profit);
        // A paper position must not remain open indefinitely: expire after 15 completed M1 bars.
        const timedOut=!sl&&!tp&&afterIndex>=14;
        if(!sl&&!tp&&!timedOut)continue;
        const outcome=sl?"SL":tp?"TP":"TIME",exitPrice=sl?Number(t.stop_loss):tp?Number(t.take_profit):bar.close;
        const riskDistance=Math.abs(Number(t.entry_price)-Number(t.stop_loss));
        const directionalMove=t.direction==="BUY"?exitPrice-Number(t.entry_price):Number(t.entry_price)-exitPrice;
        const r=sl?-1:tp?2:(riskDistance>0?Number((directionalMove/riskDistance).toFixed(4)):0);
        const ambiguous=sl&&tp,won=r>0;
        await client.query("UPDATE paper_trades SET status='CLOSED',exit_time=to_timestamp($2),exit_price=$3,outcome=$4,r_multiple=$5,ambiguous_bar=$6,updated_at=NOW() WHERE id=$1",
          [t.id,bar.time,exitPrice,outcome,r,ambiguous]);
        const lesson={title:won?"Pozitív papírügylet tanulsága":"Vesztes vagy nullás papírügylet tanulsága",
          category:won?"Eredményes minta":"Kockázat és kilépés",
          description:"Lezárt "+t.direction+" ügylet: "+outcome+", R="+r+". EMA20/50="+Number(t.ema20).toFixed(2)+"/"+Number(t.ema50).toFixed(2)+", RSI="+Number(t.rsi14).toFixed(1)+", ATR="+Number(t.atr14).toFixed(2)+"."+(ambiguous?" Az SL és TP ugyanazon gyertyán érintett volt; konzervatívan az SL számított.":timedOut?" A 15. lezárt M1 gyertyán időkorlát miatt zárult, a tényleges irányított ármozgás alapján számított R-értékkel.":""),
          source:"AI elemzés",createdAt:Date.now(),outcome,rMultiple:r,strategyVersion};
        await client.query("INSERT INTO trading_lessons(id,owner_id,lesson_data) VALUES($1,$2,$3::jsonb) ON CONFLICT(id) DO NOTHING",
          ["paper-"+t.id,ownerId,JSON.stringify(lesson)]);
        await client.query("INSERT INTO paper_learning_state(owner_id,closed_count,win_count,loss_count,cumulative_r,confidence_adjustment,last_learning_at) VALUES($1,1,$2,$3,$4,$5,NOW()) ON CONFLICT(owner_id) DO UPDATE SET closed_count=paper_learning_state.closed_count+1,win_count=paper_learning_state.win_count+EXCLUDED.win_count,loss_count=paper_learning_state.loss_count+EXCLUDED.loss_count,cumulative_r=paper_learning_state.cumulative_r+EXCLUDED.cumulative_r,confidence_adjustment=GREATEST(-10,LEAST(10,paper_learning_state.confidence_adjustment+EXCLUDED.confidence_adjustment)),last_learning_at=NOW(),updated_at=NOW()",
          [ownerId,won?1:0,won?0:1,r,won?0.25:-0.25]);
        await client.query("INSERT INTO paper_learning_audit(owner_id,event_type,event_data) VALUES($1,'PAPER_TRADE_CLOSED',$2::jsonb)",
          [ownerId,JSON.stringify({tradeId:t.id,outcome,r,ambiguous,strategyVersion})]);
        closedIds.push(String(t.id));break;
      }
    }
    const stillOpen=await client.query("SELECT direction,entry_price,risk_percent FROM paper_trades WHERE owner_id=$1 AND status='OPEN' AND strategy_version=$2 ORDER BY entry_time ASC FOR UPDATE",[ownerId,strategyVersion]);
    const openPositions=stillOpen.rows.map((row:{direction:string;entry_price:string|number;risk_percent:string|number})=>({
      direction:row.direction as "BUY"|"SELL",entryPrice:Number(row.entry_price),riskPercent:Number(row.risk_percent)
    }));
    const layerDecision=paperDirection?evaluatePaperLayerEntry({
      direction:paperDirection,price:a.last.close,atr:a.a,openPositions,
      maxPositions:5,maxTotalRiskPercent:5,riskPerTradePercent:1
    }):{allowed:false,reason:"NO_SIGNAL",favorableMove:0,referencePrice:null};
    let openedId:string|null=null;
    if(paperDirection&&layerDecision.allowed) {
      const signalId=createHash("sha256").update("XAUUSD|M1|"+a.last.time+"|"+a.direction+"|"+strategyVersion).digest("hex");
      const d=a.a*1.5,sl=a.direction==="BUY"?a.last.close-d:a.last.close+d,tp=a.direction==="BUY"?a.last.close+2*d:a.last.close-2*d;
      const confidence=Math.max(0,Math.min(100,50+Math.abs(a.e20-a.e50)/a.a*10+Math.abs(a.r-50)));
      const id=randomUUID();
      const ins=await client.query("INSERT INTO paper_trades(id,owner_id,signal_id,symbol,direction,status,entry_time,entry_price,stop_loss,take_profit,risk_percent,ema20,ema50,rsi14,atr14,confidence,strategy_version) VALUES($1,$2,$3,'XAUUSD',$4,'OPEN',to_timestamp($5),$6,$7,$8,1,$9,$10,$11,$12,$13,$14) ON CONFLICT(owner_id,signal_id) DO NOTHING RETURNING id",
        [id,ownerId,signalId,paperDirection,a.last.time,a.last.close,sl,tp,a.e20,a.e50,a.r,a.a,confidence,strategyVersion]);
      if(ins.rowCount){openedId=id;await client.query("INSERT INTO paper_learning_audit(owner_id,event_type,event_data) VALUES($1,'PAPER_TRADE_OPENED',$2::jsonb)",[ownerId,JSON.stringify({id,signalId,direction:a.direction,entry:a.last.close,sl,tp,confidence,strategyVersion})]);}
    }
    const stats=await client.query("SELECT COUNT(*) FILTER(WHERE status='OPEN')::int AS open_count,COUNT(*) FILTER(WHERE status='CLOSED')::int AS closed_count,COUNT(*) FILTER(WHERE outcome='TP' OR (outcome='TIME' AND r_multiple>0))::int AS wins,COALESCE(SUM(r_multiple) FILTER(WHERE status='CLOSED'),0)::float AS cumulative_r FROM paper_trades WHERE owner_id=$1 AND strategy_version=$2",[ownerId,strategyVersion]);
    const learning=await client.query("SELECT closed_count,last_learning_at,confidence_adjustment FROM paper_learning_state WHERE owner_id=$1",[ownerId]);
    await client.query("INSERT INTO paper_learning_audit(owner_id,event_type,event_data) VALUES($1,'PAPER_CYCLE_COMPLETED',$2::jsonb)",[ownerId,JSON.stringify({candleTime:a.last.time,signal:a.direction,openedId,closedIds,layerDecision})]);
    await client.query("COMMIT");
    const s=stats.rows[0],l=learning.rows[0]||{};
    return {openTrades:s.open_count,closedTrades:s.closed_count,winRate:s.closed_count?Number((s.wins/s.closed_count*100).toFixed(1)):0,cumulativeR:Number(s.cumulative_r),lessonsCount:Number(s.closed_count||0),lastLearningAt:l.last_learning_at||null,confidenceAdjustment:Number(l.confidence_adjustment||0),openedId,closedIds,layerDecision};
  } catch(e) { await client.query("ROLLBACK");throw e; } finally { client.release(); }
}
