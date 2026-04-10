# 04 Rule Engine

## Rule shape
Each rule has:
- instrument
- trigger type
- threshold
- persistence window
- cooldown
- action
- size policy
- risk caps
- execution mode

## Supported modes
- observe-only
- alert-only
- auto-execute

## Supported trigger families
- tick threshold
- 1-second close threshold
- N-second momentum
- local breakout / breakdown
- trailing stop
- volume surge filter

## Noise controls
- minimum liquidity
- minimum trade count
- debounce
- cooldown
- per-token tier policy
