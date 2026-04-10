# 03 Candle Engine

## Canonical bar
The canonical bar is **1 second**.

## Candle construction
For each second bucket:
- open = first trade
- high = max trade
- low = min trade
- close = last trade
- volume = sum of trades
- trade_count = count of trades

## Empty seconds
Support two modes:
- gap mode
- carry-forward mode

Default recommendation:
- carry-forward for charting
- explicit no-trade awareness for rules

## Rollups
All 5s, 15s, and 60s bars must be derived from 1-second bars.
