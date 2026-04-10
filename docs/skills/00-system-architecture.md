# 00 System Architecture

## Principle
Separate **signal**, **decision**, **execution**, and **operations**.

## Hot path
Helius stream -> normalize -> 1-second candle engine -> deterministic rule engine -> Jupiter order/build -> local sign -> Sender submit.

## Cold path
Supabase logs, replay, notifications, analytics, and operator review.

## AI placement
AI belongs in planning, review, incident analysis, summarization, migration assistance, and ops tooling.
