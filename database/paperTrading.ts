import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";

type Candle = { time:number; open:number; high:number; low:number; close:number };
const ownerId = "owner";
const strategyVersion = "xau-m1-ema20-ema50-rsi14-atr14-v1";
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
  if(c.length<51)return null;
  const v=c.map(x=>x.close),last=c[c.length-1],prev=c[c.length-2];
  const e20=ema(v,20),e50=ema(v,50),r=rsi(v);
  const tr=c.slice(1).map((x,i)=>Math.max(x.high-x.low,Math.abs(x.high-c[i].close),Math.abs(x.low-c[i].close)));
  const a=tr.slice(-14).reduce((x,y)=>x+y,0)/14;
  const direction=last.close>e20&&e20>e50&&r>=50&&r<=70&&last.close>prev.high?"BUY":
    last.close<e20&&e20<e50&&r<=50&&r>=30&&last.close<prev.low?"SELL":null;
  return {last,e20,e50,r,a,direction};
}
export async function runPaperTradingCycle(candles:Candle[]) {
  if(!Array.isArray(candles)||candles.length<51||candles.some(x=>![x.time,x.open,x.high,x.low,x.close].every(Number.isFinite)))
    throw new Error("Paper trading stopped: incomplete M1 candle data.");
  const c=[...candles].sort((a,b)=>a.time-b.time);
  for(let i=1;i<c.length;i++)if(c[i].time<=c[i-1].time)throw new Error("Paper trading stopped: duplicate candle timestamps.");
  const a=analyze(c);if(!a||a.a<=0)throw new Error("Paper trading stopped: indicators unavailable.");
  const client=await database().connect();
  try {
    await client.query("BEGIN");
    await client.query("INSERT INTO app_users(owner_id) VALUES($1) ON CONFLICT DO NOTHING",[ownerId]);
    const opened=await client.query("SELECT * FROM paper_trades WHERE owner_id=$1 AND status='OPEN' FOR UPDATE",[ownerId]);
    const closedIds:string[]=[];
    for(const t of opened.rows) {
      const after=c.filter(x=>x.time>Math.floor(new Date(t.entry_time).getTime()/1000));
      for(const bar of after) {
        const sl=t.direction==="BUY"?bar.low<=Number(t.stop_loss):bar.high>=Number(t.stop_loss);
        const tp=t.direction==="BUY"?bar.high>=Number(t.take_profit):bar.low<=Number(t.take_profit);
        if(!sl&&!tp)continue;
        const outcome=sl?"SL":"TP",r=sl?-1:2,ambiguous=sl&&tp;
        await client.query("UPDATE paper_trades SET status='CLOSED',exit_time=to_timestamp($2),exit_price=$3,outcome=$4,r_multiple=$5,ambiguous_bar=$6,updated_at=NOW() WHERE id=$1",
          [t.id,bar.time,sl?Number(t.stop_loss):Number(t.take_profit),outcome,r,ambiguous]);
        const lesson={title:sl?"Szimulált veszteség tanulsága":"Sikeres M1 trendkitörési minta",
          category:sl?"Hiba elkerülése":"Sikeres minta",
          description:"Lezárt "+t.direction+" ügylet: "+outcome+", R="+r+". EMA20/50="+Number(t.ema20).toFixed(2)+"/"+Number(t.ema50).toFixed(2)+", RSI="+Number(t.rsi14).toFixed(1)+", ATR="+Number(t.atr14).toFixed(2)+"."+(ambiguous?" Az SL és TP ugyanazon gyertyán érintett volt; konzervatívan az SL számított.":""),
          source:"AI elemzés",createdAt:Date.now(),outcome,rMultiple:r,strategyVersion};
        await client.query("INSERT INTO trading_lessons(id,owner_id,lesson_data) VALUES($1,$2,$3::jsonb) ON CONFLICT(id) DO NOTHING",
          ["paper-"+t.id,ownerId,JSON.stringify(lesson)]);
        await client.query("INSERT INTO paper_learning_state(owner_id,closed_count,win_count,loss_count,cumulative_r,confidence_adjustment,last_learning_at) VALUES($1,1,$2,$3,$4,$5,NOW()) ON CONFLICT(owner_id) DO UPDATE SET closed_count=paper_learning_state.closed_count+1,win_count=paper_learning_state.win_count+EXCLUDED.win_count,loss_count=paper_learning_state.loss_count+EXCLUDED.loss_count,cumulative_r=paper_learning_state.cumulative_r+EXCLUDED.cumulative_r,confidence_adjustment=GREATEST(-10,LEAST(10,paper_learning_state.confidence_adjustment+EXCLUDED.confidence_adjustment)),last_learning_at=NOW(),updated_at=NOW()",
          [ownerId,sl?0:1,sl?1:0,r,sl?-0.25:0.25]);
        await client.query("INSERT INTO paper_learning_audit(owner_id,event_type,event_data) VALUES($1,'PAPER_TRADE_CLOSED',$2::jsonb)",
          [ownerId,JSON.stringify({tradeId:t.id,outcome,r,ambiguous,strategyVersion})]);
        closedIds.push(String(t.id));break;
      }
    }
    const stillOpen=await client.query("SELECT id FROM paper_trades WHERE owner_id=$1 AND status='OPEN' LIMIT 1",[ownerId]);
    let openedId:string|null=null;
    if(stillOpen.rowCount===0&&a.direction) {
      const signalId=createHash("sha256").update("XAUUSD|M1|"+a.last.time+"|"+a.direction+"|"+strategyVersion).digest("hex");
      const d=a.a*1.5,sl=a.direction==="BUY"?a.last.close-d:a.last.close+d,tp=a.direction==="BUY"?a.last.close+2*d:a.last.close-2*d;
      const confidence=Math.max(0,Math.min(100,50+Math.abs(a.e20-a.e50)/a.a*10+Math.abs(a.r-50)));
      const id=randomUUID();
      const ins=await client.query("INSERT INTO paper_trades(id,owner_id,signal_id,symbol,direction,status,entry_time,entry_price,stop_loss,take_profit,risk_percent,ema20,ema50,rsi14,atr14,confidence,strategy_version) VALUES($1,$2,$3,'XAUUSD',$4,'OPEN',to_timestamp($5),$6,$7,$8,1,$9,$10,$11,$12,$13,$14) ON CONFLICT(owner_id,signal_id) DO NOTHING RETURNING id",
        [id,ownerId,signalId,a.direction,a.last.time,a.last.close,sl,tp,a.e20,a.e50,a.r,a.a,confidence,strategyVersion]);
      if(ins.rowCount){openedId=id;await client.query("INSERT INTO paper_learning_audit(owner_id,event_type,event_data) VALUES($1,'PAPER_TRADE_OPENED',$2::jsonb)",[ownerId,JSON.stringify({id,signalId,direction:a.direction,entry:a.last.close,sl,tp,confidence,strategyVersion})]);}
    }
    const stats=await client.query("SELECT COUNT(*) FILTER(WHERE status='OPEN')::int AS open_count,COUNT(*) FILTER(WHERE status='CLOSED')::int AS closed_count,COUNT(*) FILTER(WHERE outcome='TP')::int AS wins,COALESCE(SUM(r_multiple) FILTER(WHERE status='CLOSED'),0)::float AS cumulative_r FROM paper_trades WHERE owner_id=$1",[ownerId]);
    const learning=await client.query("SELECT closed_count,last_learning_at,confidence_adjustment FROM paper_learning_state WHERE owner_id=$1",[ownerId]);
    await client.query("INSERT INTO paper_learning_audit(owner_id,event_type,event_data) VALUES($1,'PAPER_CYCLE_COMPLETED',$2::jsonb)",[ownerId,JSON.stringify({candleTime:a.last.time,signal:a.direction,openedId,closedIds})]);
    await client.query("COMMIT");
    const s=stats.rows[0],l=learning.rows[0]||{};
    return {openTrades:s.open_count,closedTrades:s.closed_count,winRate:s.closed_count?Number((s.wins/s.closed_count*100).toFixed(1)):0,cumulativeR:Number(s.cumulative_r),lessonsCount:Number(l.closed_count||0),lastLearningAt:l.last_learning_at||null,confidenceAdjustment:Number(l.confidence_adjustment||0),openedId,closedIds};
  } catch(e) { await client.query("ROLLBACK");throw e; } finally { client.release(); }
}
