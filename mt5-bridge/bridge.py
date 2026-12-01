import os
import math
from datetime import datetime, timezone
from typing import Any
import MetaTrader5 as mt5
from fastapi import FastAPI, Header, HTTPException, Body
from fastapi.middleware.cors import CORSMiddleware

TOKEN = os.environ.get("MT5_BRIDGE_TOKEN", "").strip()
LOGIN = os.environ.get("MT5_LOGIN", "").strip()
PASSWORD = os.environ.get("MT5_PASSWORD", "").strip()
SERVER = os.environ.get("MT5_SERVER", "").strip()
TERMINAL_PATH = os.environ.get("MT5_TERMINAL_PATH", "").strip()
app = FastAPI(title="TAMAS AI - MT5 Guarded Execution Bridge", version="1.1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"])

def authorize(authorization: str | None) -> None:
    if not TOKEN: raise HTTPException(status_code=503, detail="Bridge token is not configured")
    if authorization != f"Bearer {TOKEN}": raise HTTPException(status_code=401, detail="Unauthorized")

def connect() -> None:
    kwargs: dict[str, Any] = {}
    if TERMINAL_PATH: kwargs["path"] = TERMINAL_PATH
    if LOGIN: kwargs["login"] = int(LOGIN)
    if PASSWORD: kwargs["password"] = PASSWORD
    if SERVER: kwargs["server"] = SERVER
    if not mt5.initialize(**kwargs):
        code, message = mt5.last_error()
        raise HTTPException(status_code=503, detail=f"MT5 initialize failed: {code} {message}")

def serial(value: Any) -> Any:
    if hasattr(value, "_asdict"): return {k: serial(v) for k, v in value._asdict().items()}
    if isinstance(value, (tuple, list)): return [serial(v) for v in value]
    if isinstance(value, datetime): return value.isoformat()
    return value

@app.get("/health")
def health(authorization: str | None = Header(default=None)):
    authorize(authorization); connect()
    try:
        info = mt5.terminal_info()
        return {"ok": bool(info and info.connected), "terminal_connected": bool(info and info.connected),
                "terminal": serial(info), "version": serial(mt5.version()),
                "checked_at": datetime.now(timezone.utc).isoformat(), "mode": "READ_ONLY"}
    finally: mt5.shutdown()

@app.get("/account")
def account(authorization: str | None = Header(default=None)):
    authorize(authorization); connect()
    try:
        info = mt5.account_info()
        if info is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"account_info failed: {code} {message}")
        return {"account": serial(info), "mode": "READ_ONLY"}
    finally: mt5.shutdown()

@app.get("/positions")
def positions(authorization: str | None = Header(default=None)):
    authorize(authorization); connect()
    try:
        items = mt5.positions_get()
        if items is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"positions_get failed: {code} {message}")
        return {"positions": serial(items), "count": len(items), "mode": "READ_ONLY"}
    finally: mt5.shutdown()

@app.get("/tick/{symbol}")
def tick(symbol: str, authorization: str | None = Header(default=None)):
    authorize(authorization); connect()
    try:
        item = mt5.symbol_info_tick(symbol)
        if item is None: raise HTTPException(status_code=404, detail=f"No tick for symbol: {symbol}")
        return {"symbol": symbol, "tick": serial(item), "mode": "READ_ONLY"}
    finally: mt5.shutdown()



@app.post("/calculate-risk")
def calculate_risk(payload: dict[str, Any] = Body(...), authorization: str | None = Header(default=None)):
    """Read-only calculation of the proposed XAUUSD loss at the supplied stop loss."""
    authorize(authorization); connect()
    try:
        symbol = str(payload.get("symbol", "")).upper()
        direction = str(payload.get("direction", "")).upper()
        volume = float(payload.get("volume", 0))
        entry = float(payload.get("entryPrice", 0))
        stop = float(payload.get("stopLoss", 0))
        if symbol != "XAUUSD" or direction not in ("BUY", "SELL"):
            raise HTTPException(status_code=400, detail="Only XAUUSD BUY/SELL risk calculations are supported")
        if not all(map(lambda x: x > 0 and x < float("inf"), (volume, entry, stop))):
            raise HTTPException(status_code=400, detail="Volume, entry and stop loss must be positive finite numbers")
        if (direction == "BUY" and stop >= entry) or (direction == "SELL" and stop <= entry):
            raise HTTPException(status_code=400, detail="Stop loss is on the wrong side of entry")
        spec = mt5.symbol_info(symbol)
        account = mt5.account_info()
        if spec is None or account is None or float(account.balance) <= 0:
            raise HTTPException(status_code=503, detail="Symbol specification or account balance unavailable")
        if volume < float(spec.volume_min) or volume > float(spec.volume_max):
            raise HTTPException(status_code=400, detail="Volume is outside broker limits")
        step = float(spec.volume_step)
        if step <= 0 or abs(round(volume / step) * step - volume) > 1e-8:
            raise HTTPException(status_code=400, detail="Volume does not match broker volume step")
        order_type = mt5.ORDER_TYPE_BUY if direction == "BUY" else mt5.ORDER_TYPE_SELL
        pnl_at_sl = mt5.order_calc_profit(order_type, symbol, volume, entry, stop)
        if pnl_at_sl is None or not float(pnl_at_sl) < 0:
            raise HTTPException(status_code=503, detail="MT5 could not calculate a valid stop-loss loss")
        loss_amount = abs(float(pnl_at_sl))
        return {
            "mode": "READ_ONLY", "source": "MT5_ORDER_CALC_PROFIT",
            "symbol": symbol, "direction": direction, "volume": volume,
            "entryPrice": entry, "stopLoss": stop, "accountBalance": float(account.balance),
            "accountCurrency": str(account.currency), "riskAmount": loss_amount,
            "riskPercent": loss_amount / float(account.balance) * 100.0,
        }
    finally:
        mt5.shutdown()

@app.get("/risk-state")
def risk_state(authorization: str | None = Header(default=None)):
    """Authoritative, read-only risk snapshot from the connected MT5 account."""
    authorize(authorization); connect()
    try:
        account = mt5.account_info()
        positions = mt5.positions_get()
        if account is None or positions is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 risk data unavailable: {code} {message}")

        now = datetime.now().astimezone()
        day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        deals = mt5.history_deals_get(day_start, now)
        if deals is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 daily history unavailable: {code} {message}")

        # Include realized deal components; fail closed if MT5 cannot provide history.
        daily_net = sum(
            float(getattr(d, "profit", 0.0) or 0.0)
            + float(getattr(d, "commission", 0.0) or 0.0)
            + float(getattr(d, "swap", 0.0) or 0.0)
            + float(getattr(d, "fee", 0.0) or 0.0)
            for d in deals
        )
        balance = float(account.balance)
        if balance <= 0:
            raise HTTPException(status_code=503, detail="Invalid account balance; risk snapshot unavailable")

        position_rows = []
        total_open_risk = 0.0
        risk_complete = True
        for position in positions:
            symbol = str(position.symbol)
            volume = float(position.volume)
            entry = float(position.price_open)
            stop = float(position.sl or 0.0)
            if stop <= 0:
                risk_complete = False
                risk_amount = None
            else:
                order_type = mt5.ORDER_TYPE_BUY if position.type == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_SELL
                risk_amount = mt5.order_calc_profit(order_type, symbol, volume, entry, stop)
                if risk_amount is None:
                    risk_complete = False
                else:
                    risk_amount = max(0.0, -float(risk_amount))
                    total_open_risk += risk_amount
            position_rows.append({
                "ticket": int(position.ticket), "symbol": symbol, "type": int(position.type),
                "volume": volume, "entry": entry, "stopLoss": stop,
                "riskAmount": risk_amount,
                "riskPercent": (risk_amount / balance * 100.0) if risk_amount is not None else None,
            })

        daily_loss_amount = max(0.0, -daily_net)
        return {
            "mode": "READ_ONLY",
            "source": "MT5_ACCOUNT_AND_HISTORY",
            "accountCurrency": str(account.currency),
            "balance": balance,
            "equity": float(account.equity),
            "dailyNetPnl": daily_net,
            "dailyLossPercent": daily_loss_amount / balance * 100.0,
            "openRiskAmount": total_open_risk if risk_complete else None,
            "openRiskPercent": total_open_risk / balance * 100.0 if risk_complete else None,
            "riskComplete": risk_complete,
            "positions": position_rows,
            "positionCount": len(position_rows),
            "checkedAt": datetime.now(timezone.utc).isoformat(),
        }
    finally:
        mt5.shutdown()


@app.get("/candles/{symbol}/M1")
def candles_m1(symbol: str, count: int = 120, authorization: str | None = Header(default=None)):
    """Read-only M1 candles. Position 1 skips the still-forming candle."""
    authorize(authorization)
    if not 2 <= count <= 500:
        raise HTTPException(status_code=400, detail="A gyertyák száma 2 és 500 közötti egész szám lehet.")
    symbol = symbol.upper()
    if symbol != "XAUUSD":
        raise HTTPException(status_code=400, detail="Only XAUUSD M1 candles are supported.")
    connect()
    try:
        if not mt5.symbol_select(symbol, True):
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 symbol_select failed: {code} {message}")
        rates = mt5.copy_rates_from_pos(symbol, mt5.TIMEFRAME_M1, 1, count)
        if rates is None or len(rates) == 0:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 M1 candles unavailable: {code} {message}")
        rows = []
        for rate in rates:
            rows.append({
                "time": int(rate["time"]),
                "timeIso": datetime.fromtimestamp(int(rate["time"]), timezone.utc).isoformat(),
                "open": float(rate["open"]),
                "high": float(rate["high"]),
                "low": float(rate["low"]),
                "close": float(rate["close"]),
                "tickVolume": int(rate["tick_volume"]),
                "spread": int(rate["spread"]),
                "realVolume": int(rate["real_volume"]),
            })
        return {"symbol": symbol, "timeframe": "M1", "count": len(rows),
                "candles": rows, "closedCandlesOnly": True, "mode": "READ_ONLY"}
    finally:
        mt5.shutdown()


def market_filling_mode(info: Any) -> int:
    """Choose only a broker-advertised market filling mode; fail closed otherwise."""
    flags = int(getattr(info, "filling_mode", 0) or 0)
    if flags & int(mt5.SYMBOL_FILLING_FOK):
        return int(mt5.ORDER_FILLING_FOK)
    if flags & int(mt5.SYMBOL_FILLING_IOC):
        return int(mt5.ORDER_FILLING_IOC)
    raise HTTPException(status_code=503, detail="A bróker nem hirdetett támogatott FOK/IOC végrehajtási módot.")

def live_execution_enabled() -> bool:
    return os.environ.get("MT5_LIVE_EXECUTION_ENABLED", "").lower() == "true" and os.environ.get("MT5_LIVE_EXECUTION_CONFIRMATION", "") == "I_ACCEPT_LIVE_TRADING_RISK"

@app.post("/orders/open")
def open_order(payload: dict[str, Any] = Body(...), authorization: str | None = Header(default=None)):
    authorize(authorization)
    if not live_execution_enabled():
        raise HTTPException(status_code=423, detail="LIVE végrehajtás zárolva: a Windows Bridge külön engedélye hiányzik.")
    connect()
    try:
        account, terminal = mt5.account_info(), mt5.terminal_info()
        symbol, direction = str(payload.get("symbol", "")).upper(), str(payload.get("direction", "")).upper()
        sl, tp = float(payload.get("stopLoss", 0)), float(payload.get("takeProfit", 0))
        risk_pct, signal = float(payload.get("riskPercent", 0)), str(payload.get("signalId", "")).strip()
        if account is None or terminal is None or not terminal.connected or not account.trade_allowed or not terminal.trade_allowed:
            raise HTTPException(status_code=423, detail="MT5 terminál/számla nem engedélyezi a kereskedést.")
        if symbol != "XAUUSD" or direction not in ("BUY", "SELL") or not signal or len(signal) > 48:
            raise HTTPException(status_code=400, detail="Csak XAUUSD BUY/SELL és érvényes signalId engedélyezett.")
        if not (0 < risk_pct <= 5 and 0 < sl < float("inf") and 0 < tp < float("inf")):
            raise HTTPException(status_code=400, detail="Érvénytelen SL/TP/kockázat; max. 5% engedélyezett.")
        now = datetime.now().astimezone()
        deals = mt5.history_deals_get(now.replace(hour=0, minute=0, second=0, microsecond=0), now)
        if deals is None or account.balance <= 0:
            raise HTTPException(status_code=503, detail="Napi előzmény vagy egyenleg nem ellenőrizhető.")
        daily_net = sum(float(getattr(d, "profit", 0) or 0) + float(getattr(d, "commission", 0) or 0) + float(getattr(d, "swap", 0) or 0) + float(getattr(d, "fee", 0) or 0) for d in deals)
        if max(0, -daily_net) / float(account.balance) * 100 >= 20:
            raise HTTPException(status_code=423, detail="20%-os napi veszteséglimit elérve.")
        positions = mt5.positions_get(symbol=symbol)
        if positions is None:
            raise HTTPException(status_code=503, detail="Nyitott pozíciók nem kérdezhetők le.")
        if any(str(p.comment).endswith(signal[-20:]) for p in positions):
            raise HTTPException(status_code=409, detail="Duplikált jelzés.")
        info, tick = mt5.symbol_info(symbol), mt5.symbol_info_tick(symbol)
        if info is None or tick is None or not mt5.symbol_select(symbol, True) or info.trade_mode == mt5.SYMBOL_TRADE_MODE_DISABLED:
            raise HTTPException(status_code=503, detail="XAUUSD instrumentum nem kereskedhető.")
        typ = mt5.ORDER_TYPE_BUY if direction == "BUY" else mt5.ORDER_TYPE_SELL
        price = float(tick.ask if direction == "BUY" else tick.bid)
        if (direction == "BUY" and not sl < price < tp) or (direction == "SELL" and not tp < price < sl):
            raise HTTPException(status_code=400, detail="SL/TP rossz oldalon van a valós piaci árhoz képest.")
        if abs(tp-price) / abs(price-sl) < 2:
            raise HTTPException(status_code=400, detail="Minimum 1:2 R:R nem teljesül.")
        per_lot = mt5.order_calc_profit(typ, symbol, 1.0, price, sl)
        if per_lot is None or per_lot >= 0:
            raise HTTPException(status_code=503, detail="SL-veszteség nem számítható.")
        budget = float(account.balance) * risk_pct / 100
        step = float(info.volume_step)
        raw_volume = (budget / abs(float(per_lot))) / step
        volume = min(float(info.volume_max), round(math.floor(raw_volume + 1e-12) * step, 8))
        if volume < float(info.volume_min):
            raise HTTPException(status_code=400, detail="Biztonságos lotméret kisebb a bróker minimumánál.")
        new_loss = mt5.order_calc_profit(typ, symbol, volume, price, sl)
        total_loss = 0.0
        for p in positions:
            if not p.sl:
                raise HTTPException(status_code=423, detail="Meglévő pozíció SL nélkül; új nyitás tiltva.")
            pt = mt5.ORDER_TYPE_BUY if p.type == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_SELL
            loss = mt5.order_calc_profit(pt, p.symbol, p.volume, p.price_open, p.sl)
            if loss is None:
                raise HTTPException(status_code=503, detail="Meglévő pozíciók kockázata nem számítható.")
            total_loss += max(0, -float(loss))
        if new_loss is None or abs(float(new_loss)) > budget * 1.001 or (total_loss + abs(float(new_loss))) / float(account.balance) * 100 > 5:
            raise HTTPException(status_code=423, detail="Az egyedi vagy összesített 5%-os kockázati korlát sérülne.")
        req = {"action": mt5.TRADE_ACTION_DEAL, "symbol": symbol, "volume": volume, "type": typ, "price": price, "sl": sl, "tp": tp, "deviation": 20, "magic": 261201, "comment": ("TAMAS:"+signal[-20:])[:31], "type_time": mt5.ORDER_TIME_GTC, "type_filling": market_filling_mode(info)}
        check = mt5.order_check(req)
        if check is None or int(check.retcode) != 0:
            raise HTTPException(status_code=400, detail="MT5 order_check elutasította: " + str(serial(check)))
        result = mt5.order_send(req)
        if result is None or int(result.retcode) != int(mt5.TRADE_RETCODE_DONE) or int(getattr(result, 'deal', 0) or 0) <= 0:
            raise HTTPException(status_code=502, detail="MT5 nem igazolta a megbízást: " + str(serial(result)))
        return {"executed": True, "mode": "LIVE", "ticket": int(result.order), "deal": int(result.deal), "volume": volume, "price": float(result.price or price), "riskAmount": abs(float(new_loss)), "riskPercent": abs(float(new_loss))/float(account.balance)*100, "retcode": int(result.retcode), "comment": str(result.comment)}
    finally:
        mt5.shutdown()

@app.post("/orders/close")
def close_order(payload: dict[str, Any] = Body(...), authorization: str | None = Header(default=None)):
    authorize(authorization)
    if not live_execution_enabled():
        raise HTTPException(status_code=423, detail="LIVE végrehajtás zárolva: a Windows Bridge külön engedélye hiányzik.")
    connect()
    try:
        ticket = int(str(payload.get("positionId", "")).strip())
        positions = mt5.positions_get(ticket=ticket) if ticket > 0 else None
        if not positions or str(positions[0].symbol).upper() != "XAUUSD":
            raise HTTPException(status_code=404, detail="A megadott XAUUSD pozíció nem található.")
        p = positions[0]
        account, terminal = mt5.account_info(), mt5.terminal_info()
        if account is None or terminal is None or not terminal.connected or not account.trade_allowed or not terminal.trade_allowed:
            raise HTTPException(status_code=423, detail="MT5 terminál/számla nem engedélyezi a kereskedést.")
        info = mt5.symbol_info(p.symbol)
        if info is None:
            raise HTTPException(status_code=503, detail="Az XAUUSD bróker-specifikációja nem érhető el.")
        tick = mt5.symbol_info_tick(p.symbol)
        if tick is None:
            raise HTTPException(status_code=503, detail="Aktuális ár nem érhető el.")
        is_buy = p.type == mt5.POSITION_TYPE_BUY
        req = {"action": mt5.TRADE_ACTION_DEAL, "symbol": p.symbol, "position": int(p.ticket), "volume": float(p.volume), "type": mt5.ORDER_TYPE_SELL if is_buy else mt5.ORDER_TYPE_BUY, "price": float(tick.bid if is_buy else tick.ask), "deviation": 20, "magic": 261201, "comment": "TAMAS:close", "type_time": mt5.ORDER_TIME_GTC, "type_filling": market_filling_mode(info)}
        check = mt5.order_check(req)
        if check is None or int(check.retcode) != 0:
            raise HTTPException(status_code=400, detail="MT5 zárási ellenőrzés elutasította: " + str(serial(check)))
        result = mt5.order_send(req)
        if result is None or int(result.retcode) != int(mt5.TRADE_RETCODE_DONE) or int(getattr(result, "deal", 0) or 0) <= 0:
            raise HTTPException(status_code=502, detail="MT5 zárás nem igazolt: " + str(serial(result)))
        return {"executed": True, "mode": "LIVE", "ticket": ticket, "deal": int(result.deal), "retcode": int(result.retcode)}
    finally:
        mt5.shutdown()

@app.get("/")
def root():
    return {"service": "TAMAS AI MT5 Bridge", "mode": "READ_ONLY", "liveExecutionImplemented": True, "liveExecutionEnabled": live_execution_enabled(), "message": "Authenticated bridge; live execution requires two explicit host-side opt-ins."}
