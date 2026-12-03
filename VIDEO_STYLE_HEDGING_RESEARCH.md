# Video-inspired XAUUSD hedging engine — research branch

This branch adds a **paper/research policy only** for the visible concepts in the supplied trading videos.

## What is grounded in the videos
- MT5 Expert Advisor / automated trade management.
- BUY and SELL activity, multiple simultaneous positions.
- Hedging / layered position management.
- Pending orders are visible in the interface.
- Basket profit handling with FIXED and RATCHET modes.
- Layer Guard / protective controls.
- ADX/DI-style directional context is visible on the first panel.

## What is not established by the videos
The videos do not disclose the source code or exact entry formula, layer spacing, pending-order offsets, lot progression, stop placement, basket money target, ratchet activation/giveback, news filter, or account risk sizing. No values are represented as copied from the original EA.

## Implemented in this branch
- Independent BUY and SELL layers; an opposite-side hedge is not rejected merely because the other direction is open.
- Duplicate signal blocking, position cap, per-layer and aggregate risk caps, daily loss stop.
- Configurable ATR layer spacing and adverse-move Layer Guard.
- Market / BUY STOP / SELL STOP input validation.
- Basket P/L aggregation with FIXED target and RATCHET giveback protection.
- Unit tests for policy decisions.

## Conservative test-only defaults in examples
The tests use 5 positions, 1% risk per layer, 5% aggregate open risk, 5% daily loss stop, 1 ATR layer spacing, and a $3 basket target. These are engineering test values, **not extracted from the videos and not live-trading recommendations**.

## Safety boundary
This module does not connect to MT5 and cannot send, modify, or close real orders. It must be integrated into a paper simulator and tested on broker-quality bid/ask data before any live implementation. The existing live engine and bridge are intentionally unchanged.
