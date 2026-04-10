# 05 Jupiter Execution

## Role
Jupiter is the execution router, not the primary signal source.

## Execution model
- Trigger already satisfied locally
- Request best route / order
- Build transaction
- Sign locally
- Execute / submit

## Requirements
- Separate quote/order logic from send logic
- Predefine slippage by token tier
- Bound retries
- Log order/build latency
- Reconcile fills against wallet state
