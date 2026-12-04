import os
import asyncio
import math
from datetime import datetime, timezone, timedelta
from typing import Any
import MetaTrader5 as mt5
from risk_guards import valid_risk_snapshot, xau_exposure_limit_reached
from account_policy import account_mode_name, is_real_account_mode
from fastapi import FastAPI, Header, HTTPException, Body
from fastapi.middleware.cors import CORSMiddleware

TOKEN = os.environ.get("MT5_BRIDGE_TOKEN", "").strip()
LOGIN = os.environ.get("MT5_LOGIN", "").strip()
PASSWORD = os.environ.get("MT5_PASSWORD", "").strip()
SERVER = os.environ.get("MT5_SERVER", "").strip()
TERMINAL_PATH = os.environ.get("MT5_TERMINAL_PATH", "").strip()
app = FastAPI(title="TAMAS AI - MT5 Guarded Execution Bridge", version="1.1.0")

# MT5 Python API is process-global. Serialize endpoint requests so concurrent
# polling (e.g. candles + risk-state) cannot race initialize()/shutdown().
_mt5_request_lock = asyncio.Lock()

@app.middleware("http")
async def serialize_mt5_requests(request, call_next):
    async with _mt5_request_lock:
        return await call_next(request)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"])

def authorize(authorization: str | None) -> None:
    if not TOKEN: raise HTTPException(status_code=503, detail="Bridge token is not configured")
    if authorization != f"Bearer {TOKEN}": raise HTTPException(status_code=401, detail="Unauthorized")

def connect() -> None:
    # Bind the Python API to the exact installed terminal instead of relying on
    # MetaTrader5's implicit terminal discovery (which can attach to no terminal
    # or the wrong instance when multiple terminals are installed).
    terminal_path = TERMINAL_PATH or r"C:\Program Files\MetaTrader 5\terminal64.exe"
    if not os.path.isfile(terminal_path):
        raise HTTPException(status_code=503, detail=f"MT5 terminal executable not found: {terminal_path}")
    kwargs: dict[str, Any] = {"path": terminal_path, "timeout": 60000}
    if LOGIN: kwargs["login"] = int(LOGIN)
    if PASSWORD: kwargs["password"] = PASSWORD
    if SERVER: kwargs["server"] = SERVER
    if not mt5.initialize(**kwargs):
        code, message = mt5.last_error()
        raise HTTPException(status_code=503, detail=f"MT5 initialize failed for {terminal_path}: {code} {message}")
    terminal = mt5.terminal_info()
    if terminal is None or not bool(getattr(terminal, "connected", False)):
        code, message = mt5.last_error()
        mt5.shutdown()
        raise HTTPException(status_code=503, detail=f"MT5 terminal IPC not connected for {terminal_path}: {code} {message}")

def mt5_server_utc_offset(at_utc: datetime | None = None) -> timedelta:
    """Vantage MT5 server uses GMT+2 in US winter and GMT+3 during US DST."""
    reference = at_utc or datetime.now(timezone.utc)
    if reference.tzinfo is None:
        reference = reference.replace(tzinfo=timezone.utc)
    year = reference.astimezone(timezone.utc).year
    march_first = datetime(year, 3, 1, tzinfo=timezone.utc)
    november_first = datetime(year, 11, 1, tzinfo=timezone.utc)
    second_sunday_march = 1 + ((6 - march_first.weekday()) % 7) + 7
    first_sunday_november = 1 + ((6 - november_first.weekday()) % 7)
    dst_start = datetime(year, 3, second_sunday_march, 7, tzinfo=timezone.utc)
    dst_end = datetime(year, 11, first_sunday_november, 6, tzinfo=timezone.utc)
    return timedelta(hours=3 if dst_start <= reference.astimezone(timezone.utc) < dst_end else 2)

def mt5_server_epoch_to_utc(epoch_seconds: float) -> datetime:
    """Convert Vantage's server-clock epoch representation to a true UTC instant."""
    raw = datetime.fromtimestamp(epoch_seconds, timezone.utc)
    return raw - mt5_server_utc_offset(raw)

def serial(value: Any) -> Any:
    if hasattr(value, "_asdict"): return {k: serial(v) for k, v in value._asdict().items()}
    if isinstance(value, (tuple, list)): return [serial(v) for v in value]
    if isinstance(value, datetime): return value.isoformat()
    return value

def calculate_daily_risk(account: Any, positions: Any) -> dict[str, float]:
    """Today's realized and floating P/L, based on UTC MT5 history boundaries."""
    now_utc = datetime.now(timezone.utc)
    # Vantage trading day follows its server clock (GMT+2/GMT+3), not UTC midnight.
    server_offset = mt5_server_utc_offset(now_utc)
    server_now = now_utc + server_offset
    day_start_utc = server_now.replace(hour=0, minute=0, second=0, microsecond=0) - server_offset
    deals = mt5.history_deals_get(day_start_utc, now_utc)
    if deals is None:
        code, message = mt5.last_error()
        raise HTTPException(status_code=503, detail=f"MT5 daily history unavailable: {code} {message}")
    realized = sum(
        float(getattr(d, "profit", 0.0) or 0.0)
        + float(getattr(d, "commission", 0.0) or 0.0)
        + float(getattr(d, "swap", 0.0) or 0.0)
        + float(getattr(d, "fee", 0.0) or 0.0)
        for d in deals
    )
    floating = sum(
        float(getattr(p, "profit", 0.0) or 0.0)
        + float(getattr(p, "swap", 0.0) or 0.0)
        for p in positions
    )
    balance = float(account.balance)
    if not all(math.isfinite(value) for value in (realized, floating, balance)):
        raise HTTPException(status_code=503, detail="Non-finite MT5 balance or P/L; daily risk unavailable")
    day_start_balance = balance - realized
    if not math.isfinite(day_start_balance) or day_start_balance <= 0:
        raise HTTPException(status_code=503, detail="Invalid start-of-day balance; daily risk unavailable")
    daily_total = realized + floating
    if not math.isfinite(daily_total):
        raise HTTPException(status_code=503, detail="Non-finite daily P/L; daily risk unavailable")
    return {
        "realizedPnl": realized,
        "floatingPnl": floating,
        "dailyNetPnl": daily_total,
        "dayStartBalance": day_start_balance,
        "dailyLossPercent": max(0.0, -daily_total) / day_start_balance * 100.0,
    }

@app.get("/health")
def health(authorization: str | None = Header(default=None)):
    authorize(authorization); connect()
    try:
        info = mt5.terminal_info()
        account = mt5.account_info()
        account_trade_mode_raw = getattr(account, "trade_mode", None) if account is not None else None
        account_mode = account_mode_name(account_trade_mode_raw)
        return {"ok": bool(info and info.connected and account is not None),
                "terminal_connected": bool(info and info.connected),
                "accountMode": account_mode,
                "accountTradeModeRaw": int(account_trade_mode_raw) if account_trade_mode_raw is not None else None,
                "accountReal": is_real_account_mode(account_trade_mode_raw),
                "accountServer": str(getattr(account, "server", "") or "") if account is not None else "",
                "accountCompany": str(getattr(account, "company", "") or "") if account is not None else "",
                "liveExecutionEnabled": live_execution_enabled(),
                "liveExecutionBlockers": (
                    ([] if os.environ.get("MT5_LIVE_EXECUTION_ENABLED", "").lower() == "true" else ["MT5_LIVE_EXECUTION_ENABLED"])
                    + ([] if os.environ.get("MT5_LIVE_EXECUTION_CONFIRMATION", "") == "I_ACCEPT_LIVE_TRADING_RISK" else ["MT5_LIVE_EXECUTION_CONFIRMATION"])
                ),
                "terminal": serial(info), "version": serial(mt5.version()),
                "checked_at": datetime.now(timezone.utc).isoformat(), "mode": "GUARDED_EXECUTION"}
    finally: mt5.shutdown()

@app.get("/account")
def account(authorization: str | None = Header(default=None)):
    authorize(authorization); connect()
    try:
        info = mt5.account_info()
        if info is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"account_info failed: {code} {message}")
        return {"account": serial(info), "accountMode": account_mode_name(getattr(info, "trade_mode", None)),
                "accountReal": is_real_account_mode(getattr(info, "trade_mode", None)),
                "mode": "READ_ONLY"}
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
    """Read-only tick snapshot; select the symbol before requesting its latest quote."""
    authorize(authorization); connect()
    try:
        normalized = symbol.upper()
        if normalized != "XAUUSD":
            raise HTTPException(status_code=400, detail="Only XAUUSD tick data is supported.")
        if not mt5.symbol_select(normalized, True):
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 symbol_select failed: {code} {message}")
        item = mt5.symbol_info_tick(normalized)
        if item is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 XAUUSD tick unavailable: {code} {message}")
        bid, ask = float(item.bid), float(item.ask)
        tick_time = int(getattr(item, "time", 0) or 0)
        tick_time_msc = int(getattr(item, "time_msc", 0) or 0)
        now = datetime.now(timezone.utc)
        tick_epoch = (tick_time_msc / 1000 if tick_time_msc > 0 else float(tick_time)) if (tick_time_msc > 0 or tick_time > 0) else None
        corrected_tick_time = mt5_server_epoch_to_utc(tick_epoch) if tick_epoch is not None else None
        age_seconds = round((now - corrected_tick_time).total_seconds(), 3) if corrected_tick_time is not None else None
        return {
            "symbol": normalized,
            "tick": serial(item),
            "checkedAt": now.isoformat(),
            "tickTime": corrected_tick_time.isoformat() if corrected_tick_time is not None else None,
            "ageSeconds": age_seconds,
            "bidAskValid": bool(math.isfinite(bid) and math.isfinite(ask) and 0 < bid <= ask),
            "mode": "READ_ONLY",
        }
    finally:
        mt5.shutdown()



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
        pending_orders = mt5.orders_get()
        if account is None or positions is None or pending_orders is None:
            code, message = mt5.last_error()
            raise HTTPException(status_code=503, detail=f"MT5 risk data unavailable: {code} {message}")

        daily = calculate_daily_risk(account, positions)
        daily_net = daily["dailyNetPnl"]
        balance = float(account.balance)
        equity = float(account.equity)
        if not math.isfinite(balance) or balance <= 0 or not math.isfinite(equity) or equity <= 0:
            raise HTTPException(status_code=503, detail="Invalid account balance or equity; risk snapshot unavailable")

        position_rows = []
        risk_issues = []
        total_open_risk = 0.0
        risk_complete = True
        for position in positions:
            symbol = str(position.symbol)
            volume = float(position.volume)
            entry = float(position.price_open)
            stop = float(position.sl or 0.0)
            position_direction = (
                "BUY" if position.type == mt5.POSITION_TYPE_BUY
                else "SELL" if position.type == mt5.POSITION_TYPE_SELL
                else ""
            )
            if not valid_risk_snapshot(position_direction, entry, stop, volume):
                risk_complete = False
                reason = "MISSING_STOP_LOSS" if stop <= 0 else "INVALID_POSITION_RISK_INPUT"
                risk_issues.append({"kind": "position", "ticket": int(position.ticket), "symbol": symbol, "reason": reason, "stopLoss": stop})
                risk_amount = None
            else:
                order_type = mt5.ORDER_TYPE_BUY if position_direction == "BUY" else mt5.ORDER_TYPE_SELL
                raw_risk = mt5.order_calc_profit(order_type, symbol, volume, entry, stop)
                if raw_risk is None or not math.isfinite(float(raw_risk)):
                    risk_complete = False
                    risk_issues.append({"kind": "position", "ticket": int(position.ticket), "symbol": symbol, "reason": "MT5_STOP_LOSS_CALCULATION_FAILED", "stopLoss": stop})
                    risk_amount = None
                else:
                    # A stop moved into profit is valid and contributes zero downside risk.
                    risk_amount = max(0.0, -float(raw_risk))
                    total_open_risk += risk_amount
                    if not math.isfinite(total_open_risk):
                        risk_complete = False
                        total_open_risk = 0.0
                        risk_amount = None
            position_rows.append({
                "ticket": int(position.ticket), "symbol": symbol, "type": int(position.type),
                "volume": volume, "entry": entry, "stopLoss": stop,
                "magic": int(getattr(position, "magic", 0) or 0), "comment": str(getattr(position, "comment", "") or ""),
                "riskAmount": risk_amount,
                "riskPercent": (risk_amount / balance * 100.0) if risk_amount is not None else None,
            })

        pending_rows = []
        buy_pending_types = {
            getattr(mt5, "ORDER_TYPE_BUY_LIMIT", -1001),
            getattr(mt5, "ORDER_TYPE_BUY_STOP", -1002),
            getattr(mt5, "ORDER_TYPE_BUY_STOP_LIMIT", -1003),
        }
        sell_pending_types = {
            getattr(mt5, "ORDER_TYPE_SELL_LIMIT", -1004),
            getattr(mt5, "ORDER_TYPE_SELL_STOP", -1005),
            getattr(mt5, "ORDER_TYPE_SELL_STOP_LIMIT", -1006),
        }
        for order in pending_orders:
            symbol = str(order.symbol)
            volume = float(order.volume_current or order.volume_initial)
            entry = float(order.price_open)
            stop = float(order.sl or 0.0)
            order_type = int(order.type)
            if order_type in buy_pending_types:
                pending_direction = "BUY"
                pending_side = mt5.ORDER_TYPE_BUY
            elif order_type in sell_pending_types:
                pending_direction = "SELL"
                pending_side = mt5.ORDER_TYPE_SELL
            else:
                pending_direction = ""
                pending_side = None
            if not valid_risk_snapshot(pending_direction, entry, stop, volume, require_adverse_stop=True):
                risk_complete = False
                reason = "MISSING_PENDING_ORDER_STOP_LOSS" if stop <= 0 else "INVALID_PENDING_ORDER_RISK_INPUT"
                risk_issues.append({"kind": "pending_order", "ticket": int(order.ticket), "symbol": symbol, "reason": reason, "stopLoss": stop})
                risk_amount = None
            else:
                raw_risk = mt5.order_calc_profit(pending_side, symbol, volume, entry, stop)
                if raw_risk is None or not math.isfinite(float(raw_risk)) or float(raw_risk) >= 0:
                    # A pending order must have an adverse stop that produces a loss at its entry.
                    risk_complete = False
                    risk_issues.append({"kind": "pending_order", "ticket": int(order.ticket), "symbol": symbol, "reason": "PENDING_ORDER_STOP_LOSS_CALCULATION_FAILED", "stopLoss": stop})
                    risk_amount = None
                else:
                    risk_amount = abs(float(raw_risk))
            if risk_amount is None:
                risk_complete = False
            else:
                total_open_risk += risk_amount
                if not math.isfinite(total_open_risk):
                    risk_complete = False
                    total_open_risk = 0.0
                    risk_amount = None
            pending_rows.append({
                "ticket": int(order.ticket), "symbol": symbol, "type": order_type,
                "volume": volume, "entry": entry, "stopLoss": stop,
                "magic": int(getattr(order, "magic", 0) or 0),
                "comment": str(getattr(order, "comment", "") or ""),
                "riskAmount": risk_amount,
                "riskPercent": (risk_amount / balance * 100.0) if risk_amount is not None else None,
            })

        return {
            "mode": "READ_ONLY",
            "source": "MT5_ACCOUNT_AND_HISTORY",
            "accountCurrency": str(account.currency),
            "balance": balance,
            "equity": equity,
            "dailyNetPnl": daily_net,
            "dailyRealizedPnl": daily["realizedPnl"],
            "floatingPnl": daily["floatingPnl"],
            "dayStartBalance": daily["dayStartBalance"],
            "dailyLossPercent": daily["dailyLossPercent"],
            "openRiskAmount": total_open_risk if risk_complete else None,
            "openRiskPercent": total_open_risk / balance * 100.0 if risk_complete else None,
            "riskComplete": risk_complete,
            "riskIssues": risk_issues,
            "positions": position_rows,
            "positionCount": len(position_rows),
            "pendingOrders": pending_rows,
            "pendingOrderCount": len(pending_rows),
            "xauExposureCount": sum(1 for item in position_rows if item["symbol"].upper() == "XAUUSD") + sum(1 for item in pending_rows if item["symbol"].upper() == "XAUUSD"),
            "checkedAt": datetime.now(timezone.utc).isoformat(),
        }
    finally:
        mt5.shutdown()


@app.get("/symbol-spec/{symbol}")
def symbol_spec(symbol: str, authorization: str | None = Header(default=None)):
    authorize(authorization)
    if symbol.upper() != "XAUUSD":
        raise HTTPException(status_code=400, detail="Only XAUUSD symbol specifications are supported.")
    connect()
    try:
        if not mt5.symbol_select("XAUUSD", True):
            raise HTTPException(status_code=503, detail="XAUUSD symbol could not be selected.")
        info = mt5.symbol_info("XAUUSD")
        if info is None:
            raise HTTPException(status_code=503, detail="XAUUSD symbol specification unavailable.")
        return {
            "symbol": "XAUUSD", "mode": "READ_ONLY",
            "tick_size": float(getattr(info, "trade_tick_size", 0.0) or info.point or 0.0),
            "tick_value_loss": float(getattr(info, "trade_tick_value_loss", 0.0) or getattr(info, "trade_tick_value", 0.0) or 0.0),
            "volume_min": float(info.volume_min), "volume_max": float(info.volume_max),
            "volume_step": float(info.volume_step), "point": float(info.point or 0.0),
            "digits": int(info.digits), "trade_stops_level": int(getattr(info, "trade_stops_level", 0) or 0),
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
                "time": int(mt5_server_epoch_to_utc(int(rate["time"])).timestamp()),
                "timeIso": mt5_server_epoch_to_utc(int(rate["time"])).isoformat(),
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
        if not is_real_account_mode(getattr(account, "trade_mode", None)):
            raise HTTPException(status_code=423, detail="LIVE megbízás csak egyértelműen REAL típusú MT5 számlán engedélyezett.")
        if symbol != "XAUUSD" or direction not in ("BUY", "SELL") or not signal or len(signal) > 48:
            raise HTTPException(status_code=400, detail="Csak XAUUSD BUY/SELL és érvényes signalId engedélyezett.")
        if not (0 < risk_pct <= 1 and 0 < sl < float("inf") and 0 < tp < float("inf")):
            raise HTTPException(status_code=400, detail="Érvénytelen SL/TP/kockázat; max. 1% engedélyezett.")
        all_positions = mt5.positions_get()
        all_orders = mt5.orders_get()
        if all_positions is None or all_orders is None or not math.isfinite(float(account.balance)) or float(account.balance) <= 0:
            raise HTTPException(status_code=503, detail="Nyitott pozíciók, függő megbízások vagy egyenleg nem ellenőrizhető.")
        if xau_exposure_limit_reached(all_positions, all_orders, max_positions=5):
            raise HTTPException(status_code=423, detail="Elérte az 5 nyitott XAUUSD pozícióra beállított biztonsági korlátot.")
        daily = calculate_daily_risk(account, all_positions)
        if daily["dailyLossPercent"] >= 5:
            raise HTTPException(status_code=423, detail="5%-os napi veszteséglimit elérve (a lebegő eredménnyel együtt).")
        positions = [p for p in all_positions if str(p.symbol).upper() == symbol]
        if any(str(p.comment).endswith(signal[-20:]) for p in positions) or any(
            str(o.symbol).upper() == symbol and str(getattr(o, "comment", "") or "").endswith(signal[-20:])
            for o in all_orders
        ):
            raise HTTPException(status_code=409, detail="Duplikált jelzés pozícióban vagy függő megbízásban.")
        now_utc = datetime.now(timezone.utc)
        server_offset = mt5_server_utc_offset(now_utc)
        server_now = now_utc + server_offset
        day_start_utc = server_now.replace(hour=0, minute=0, second=0, microsecond=0) - server_offset
        todays_deals = mt5.history_deals_get(day_start_utc, now_utc)
        if todays_deals is None:
            raise HTTPException(status_code=503, detail="A napi MT5 ügyletelőzmény nem ellenőrizhető; duplikációvédelem leállt.")
        if any(int(getattr(d, "magic", 0) or 0) == 261201 and str(getattr(d, "comment", "") or "").endswith(signal[-20:]) for d in todays_deals):
            raise HTTPException(status_code=409, detail="Ez a TAMÁS AI jelzés már szerepel a mai MT5 előzményekben.")
        info, tick = mt5.symbol_info(symbol), mt5.symbol_info_tick(symbol)
        if info is None or tick is None or not mt5.symbol_select(symbol, True) or info.trade_mode in (mt5.SYMBOL_TRADE_MODE_DISABLED, mt5.SYMBOL_TRADE_MODE_CLOSEONLY):
            raise HTTPException(status_code=503, detail="XAUUSD instrumentum nem kereskedhető nyitásra.")
        tick_time = int(getattr(tick, "time", 0) or 0)
        if tick_time <= 0 or abs((datetime.now(timezone.utc) - mt5_server_epoch_to_utc(tick_time)).total_seconds()) > 30:
            raise HTTPException(status_code=503, detail="Az XAUUSD piaci ár elavult; új pozíció tiltva.")
        bid, ask = float(tick.bid), float(tick.ask)
        if not (math.isfinite(bid) and math.isfinite(ask) and 0 < bid <= ask):
            raise HTTPException(status_code=503, detail="Az XAUUSD vételi/eladási ár hibás.")
        try:
            max_spread = float(os.environ.get("MT5_MAX_XAUUSD_SPREAD", "0.80"))
        except ValueError:
            raise HTTPException(status_code=503, detail="Az MT5_MAX_XAUUSD_SPREAD beállítása hibás.")
        if not math.isfinite(max_spread) or max_spread <= 0:
            raise HTTPException(status_code=503, detail="Az MT5_MAX_XAUUSD_SPREAD értékének pozitív számnak kell lennie.")
        current_spread = ask - bid
        if current_spread > max_spread:
            raise HTTPException(status_code=423, detail=f"Az XAUUSD spread ({current_spread:.3f}) meghaladja a {max_spread:.3f} korlátot.")
        if direction == "BUY" and info.trade_mode == mt5.SYMBOL_TRADE_MODE_SHORTONLY:
            raise HTTPException(status_code=423, detail="A bróker jelenleg nem enged BUY irányú XAUUSD ügyletet.")
        if direction == "SELL" and info.trade_mode == mt5.SYMBOL_TRADE_MODE_LONGONLY:
            raise HTTPException(status_code=423, detail="A bróker jelenleg nem enged SELL irányú XAUUSD ügyletet.")
        typ = mt5.ORDER_TYPE_BUY if direction == "BUY" else mt5.ORDER_TYPE_SELL
        price = float(tick.ask if direction == "BUY" else tick.bid)
        if (direction == "BUY" and not sl < price < tp) or (direction == "SELL" and not tp < price < sl):
            raise HTTPException(status_code=400, detail="SL/TP rossz oldalon van a valós piaci árhoz képest.")
        tick_size = float(getattr(info, "trade_tick_size", 0.0) or info.point or 0.0)
        point = float(info.point or 0.0)
        if tick_size <= 0 or point <= 0:
            raise HTTPException(status_code=503, detail="A bróker ár-lépés specifikációja nem érhető el.")
        price_tolerance = max(1e-9, tick_size * 1e-6)

        # Snap SL/TP to the broker's actual tradable tick grid. Round stops
        # outward (never closer to entry) so precision correction cannot
        # silently increase the planned risk. Re-check side, stop distance,
        # reward/risk and monetary risk below using these adjusted levels.
        def snap_to_tick(value: float, *, upward: bool) -> float:
            units = value / tick_size
            epsilon = 1e-10
            snapped_units = math.ceil(units - epsilon) if upward else math.floor(units + epsilon)
            return round(snapped_units * tick_size, int(info.digits))

        if direction == "BUY":
            sl = snap_to_tick(sl, upward=False)
            tp = snap_to_tick(tp, upward=True)
        else:
            sl = snap_to_tick(sl, upward=True)
            tp = snap_to_tick(tp, upward=False)

        for label, level in (("Stop Loss", sl), ("Take Profit", tp)):
            if not math.isfinite(level) or abs(round(level / tick_size) * tick_size - level) > price_tolerance:
                raise HTTPException(status_code=400, detail=f"{label} nem igazítható a bróker {tick_size} ár-lépéséhez.")
        if (direction == "BUY" and not sl < price < tp) or (direction == "SELL" and not tp < price < sl):
            raise HTTPException(status_code=400, detail="A kerekített SL/TP rossz oldalra került; megbízás tiltva.")
        min_stop_distance = float(getattr(info, "trade_stops_level", 0) or 0) * point
        if direction == "BUY":
            sl_distance, tp_distance = price - sl, tp - price
        else:
            sl_distance, tp_distance = sl - price, price - tp
        if sl_distance + price_tolerance < min_stop_distance or tp_distance + price_tolerance < min_stop_distance:
            raise HTTPException(status_code=400, detail=f"Az SL/TP közelebb van a piachoz, mint a bróker minimum {min_stop_distance} ár-távolsága.")
        if abs(tp-price) / abs(price-sl) < 2:
            raise HTTPException(status_code=400, detail="Minimum 1:2 R:R nem teljesül.")
        per_lot = mt5.order_calc_profit(typ, symbol, 1.0, price, sl)
        if per_lot is None or not math.isfinite(float(per_lot)) or float(per_lot) >= 0:
            raise HTTPException(status_code=503, detail="SL-veszteség nem számítható.")
        balance = float(account.balance)
        min_volume, max_volume, step = float(info.volume_min), float(info.volume_max), float(info.volume_step)
        if not all(math.isfinite(v) and v > 0 for v in (balance, min_volume, max_volume, step)) or min_volume > max_volume:
            raise HTTPException(status_code=503, detail="A számlaegyenleg vagy bróker lotméret-specifikáció hibás.")
        budget = balance * risk_pct / 100
        if not math.isfinite(budget) or budget <= 0:
            raise HTTPException(status_code=503, detail="A kockázati keret nem számítható.")
        raw_volume = (budget / abs(float(per_lot))) / step
        if not math.isfinite(raw_volume) or raw_volume <= 0:
            raise HTTPException(status_code=503, detail="A biztonságos lotméret nem számítható.")
        volume = min(max_volume, round(math.floor(raw_volume + 1e-12) * step, 8))
        if not math.isfinite(volume) or volume < min_volume:
            # Never round a sub-minimum risk-sized position up to the broker's
            # minimum: that would exceed the caller's stated risk budget.
            minimum_loss = mt5.order_calc_profit(typ, symbol, min_volume, price, sl)
            if minimum_loss is None or not math.isfinite(float(minimum_loss)) or float(minimum_loss) >= 0:
                raise HTTPException(status_code=503, detail="A bróker minimum lotméretének kockázata nem számítható; megbízás tiltva.")
            minimum_risk_percent = abs(float(minimum_loss)) / balance * 100.0
            required_balance = abs(float(minimum_loss)) / (risk_pct / 100.0)
            raise HTTPException(
                status_code=400,
                detail=(
                    f"A bróker minimum {min_volume:g} lotja ezen SL mellett "
                    f"{minimum_risk_percent:.2f}% kockázat lenne, a beállított limit {risk_pct:.2f}%. "
                    f"Ehhez legalább {required_balance:.2f} {account.currency} egyenleg kellene ezen a stop-távolságon. "
                    "A robot nem emeli meg automatikusan a lotméretet; ezt a belépést kihagyja."
                ),
            )
        new_loss = mt5.order_calc_profit(typ, symbol, volume, price, sl)
        if new_loss is None or not math.isfinite(float(new_loss)) or float(new_loss) >= 0:
            raise HTTPException(status_code=503, detail="A számított pozíció kockázata nem érvényes.")
        total_loss = 0.0
        for p in all_positions:
            position_direction = (
                "BUY" if p.type == mt5.POSITION_TYPE_BUY
                else "SELL" if p.type == mt5.POSITION_TYPE_SELL
                else ""
            )
            if not valid_risk_snapshot(position_direction, p.price_open, p.sl, p.volume):
                raise HTTPException(status_code=423, detail="Meglévő pozíció SL/ár/lot adata hibás vagy hiányos; új nyitás tiltva.")
            pt = mt5.ORDER_TYPE_BUY if position_direction == "BUY" else mt5.ORDER_TYPE_SELL
            loss = mt5.order_calc_profit(pt, p.symbol, p.volume, p.price_open, p.sl)
            if loss is None or not math.isfinite(float(loss)):
                raise HTTPException(status_code=503, detail="Meglévő pozíciók kockázata nem számítható.")
            total_loss += max(0.0, -float(loss))
            if not math.isfinite(total_loss):
                raise HTTPException(status_code=503, detail="A meglévő pozíciók összesített kockázata hibás.")
        buy_pending_types = {
            getattr(mt5, "ORDER_TYPE_BUY_LIMIT", -1001),
            getattr(mt5, "ORDER_TYPE_BUY_STOP", -1002),
            getattr(mt5, "ORDER_TYPE_BUY_STOP_LIMIT", -1003),
        }
        sell_pending_types = {
            getattr(mt5, "ORDER_TYPE_SELL_LIMIT", -1004),
            getattr(mt5, "ORDER_TYPE_SELL_STOP", -1005),
            getattr(mt5, "ORDER_TYPE_SELL_STOP_LIMIT", -1006),
        }
        for order in all_orders:
            pending_type = int(order.type)
            if pending_type in buy_pending_types:
                pending_direction = "BUY"
                pending_side = mt5.ORDER_TYPE_BUY
            elif pending_type in sell_pending_types:
                pending_direction = "SELL"
                pending_side = mt5.ORDER_TYPE_SELL
            else:
                raise HTTPException(status_code=503, detail="Ismeretlen függő megbízástípus; kockázat nem számítható.")
            pending_volume = float(order.volume_current or order.volume_initial)
            if not valid_risk_snapshot(
                pending_direction, order.price_open, order.sl, pending_volume, require_adverse_stop=True
            ):
                raise HTTPException(status_code=423, detail="Meglévő függő megbízás SL/ár/lot adata hibás; új nyitás tiltva.")
            pending_loss = mt5.order_calc_profit(
                pending_side, order.symbol, pending_volume, float(order.price_open), float(order.sl)
            )
            if pending_loss is None or not math.isfinite(float(pending_loss)) or float(pending_loss) >= 0:
                raise HTTPException(status_code=503, detail="Függő megbízás kockázata nem érvényes vagy nem veszteség az SL-nél.")
            total_loss += abs(float(pending_loss))
            if not math.isfinite(total_loss):
                raise HTTPException(status_code=503, detail="A függő megbízások összesített kockázata hibás.")
        if new_loss is None or abs(float(new_loss)) > budget * 1.001 or (total_loss + abs(float(new_loss))) / float(account.balance) * 100 > 5:
            raise HTTPException(status_code=423, detail="Az egyedi 1%-os vagy összesített 5%-os kockázati korlát sérülne.")
        required_margin = mt5.order_calc_margin(typ, symbol, volume, price)
        free_margin = float(getattr(account, "margin_free", 0.0) or 0.0)
        if required_margin is None or not math.isfinite(float(required_margin)) or float(required_margin) <= 0 or not math.isfinite(free_margin) or free_margin <= 0 or float(required_margin) > free_margin * 0.8:
            raise HTTPException(status_code=423, detail="A szükséges fedezet vagy a 20%-os szabad fedezeti tartalék nem biztosított.")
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
        if int(getattr(positions[0], "magic", 0) or 0) != 261201 or not str(getattr(positions[0], "comment", "") or "").startswith("TAMAS:"):
            raise HTTPException(status_code=403, detail="A TAMÁS AI csak a saját, általa nyitott XAUUSD pozícióit zárhatja.")
        p = positions[0]
        account, terminal = mt5.account_info(), mt5.terminal_info()
        if account is None or terminal is None or not terminal.connected or not account.trade_allowed or not terminal.trade_allowed:
            raise HTTPException(status_code=423, detail="MT5 terminál/számla nem engedélyezi a kereskedést.")
        if not is_real_account_mode(getattr(account, "trade_mode", None)):
            raise HTTPException(status_code=423, detail="LIVE pozíciózárás csak egyértelműen REAL típusú MT5 számlán engedélyezett.")
        info = mt5.symbol_info(p.symbol)
        if info is None:
            raise HTTPException(status_code=503, detail="Az XAUUSD bróker-specifikációja nem érhető el.")
        tick = mt5.symbol_info_tick(p.symbol)
        if tick is None:
            raise HTTPException(status_code=503, detail="Aktuális ár nem érhető el.")
        tick_time = int(getattr(tick, "time", 0) or 0)
        if tick_time <= 0 or abs((datetime.now(timezone.utc) - mt5_server_epoch_to_utc(tick_time)).total_seconds()) > 30:
            raise HTTPException(status_code=503, detail="A záráshoz szükséges XAUUSD piaci ár elavult.")
        if not all(math.isfinite(float(value)) and float(value) > 0 for value in (tick.bid, tick.ask)) or float(tick.bid) > float(tick.ask):
            raise HTTPException(status_code=503, detail="A záráshoz kapott XAUUSD ár hibás.")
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


@app.get("/execution/readiness")
def execution_readiness(authorization: str | None = Header(default=None)):
    """Read-only preflight for guarded LIVE execution; never submits an order."""
    authorize(authorization)
    blockers: list[str] = []
    if not live_execution_enabled():
        blockers.append("MT5_LIVE_EXECUTION_ENABLED_AND_CONFIRMATION")
    connect()
    try:
        account = mt5.account_info()
        terminal = mt5.terminal_info()
        if account is None:
            blockers.append("ACCOUNT_UNAVAILABLE")
        if terminal is None or not bool(getattr(terminal, "connected", False)):
            blockers.append("TERMINAL_DISCONNECTED")
        if account is not None:
            if not is_real_account_mode(getattr(account, "trade_mode", None)):
                blockers.append("REAL_ACCOUNT_REQUIRED")
            if not bool(getattr(account, "trade_allowed", False)):
                blockers.append("ACCOUNT_TRADE_DISABLED")
            balance = float(getattr(account, "balance", 0.0) or 0.0)
            if not math.isfinite(balance) or balance <= 0:
                blockers.append("INVALID_ACCOUNT_BALANCE")
        if terminal is not None and not bool(getattr(terminal, "trade_allowed", False)):
            blockers.append("TERMINAL_TRADE_DISABLED")
        if not mt5.symbol_select("XAUUSD", True):
            blockers.append("XAUUSD_SYMBOL_NOT_SELECTED")
        info = mt5.symbol_info("XAUUSD")
        tick = mt5.symbol_info_tick("XAUUSD")
        if info is None or tick is None:
            blockers.append("XAUUSD_MARKET_DATA_UNAVAILABLE")
        else:
            bid, ask = float(getattr(tick, "bid", 0.0) or 0.0), float(getattr(tick, "ask", 0.0) or 0.0)
            if not (math.isfinite(bid) and math.isfinite(ask) and 0 < bid <= ask):
                blockers.append("XAUUSD_INVALID_BID_ASK")
            tick_time = int(getattr(tick, "time", 0) or 0)
            if tick_time <= 0 or abs((datetime.now(timezone.utc) - mt5_server_epoch_to_utc(tick_time)).total_seconds()) > 30:
                blockers.append("XAUUSD_STALE_TICK")
            try:
                max_spread = float(os.environ.get("MT5_MAX_XAUUSD_SPREAD", "0.80"))
                if not math.isfinite(max_spread) or max_spread <= 0 or ask - bid > max_spread:
                    blockers.append("XAUUSD_SPREAD_BLOCKED")
            except (TypeError, ValueError):
                blockers.append("INVALID_MAX_SPREAD_SETTING")
            if int(getattr(info, "trade_mode", -1)) in (
                getattr(mt5, "SYMBOL_TRADE_MODE_DISABLED", -10),
                getattr(mt5, "SYMBOL_TRADE_MODE_CLOSEONLY", -11),
            ):
                blockers.append("XAUUSD_NOT_OPEN_FOR_NEW_TRADES")
        return {
            "ready": len(blockers) == 0,
            "liveExecutionEnabled": live_execution_enabled(),
            "blockers": blockers,
            "accountMode": account_mode_name(getattr(account, "trade_mode", None)) if account is not None else "UNKNOWN",
            "accountServer": str(getattr(account, "server", "") or "") if account is not None else "",
            "symbol": "XAUUSD",
            "checkedAt": datetime.now(timezone.utc).isoformat(),
            "note": "Preflight only; no order was sent.",
        }
    finally:
        mt5.shutdown()

@app.get("/")
def root():
    return {"service": "TAMAS AI MT5 Bridge", "mode": "GUARDED_EXECUTION", "liveExecutionImplemented": True, "liveExecutionEnabled": live_execution_enabled(), "message": "Authenticated bridge; live execution requires two explicit host-side opt-ins."}
