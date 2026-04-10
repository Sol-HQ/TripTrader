# Repository tree

```text
solana-trading-agent-stack/
  .github/
    copilot-instructions.md
    prompts/
  docs/
    architecture/
    llm/
    runbooks/
    skills/
  services/
    trading-bot/
      src/
        config.ts          # env loading
        types.ts           # all internal contracts
        index.ts           # main entry — wires everything
        ingest/
          helius-stream.ts # Helius Enhanced WSS connection
        market/
          candle-engine.ts # in-memory 1s candle ring buffer
        rules/
          engine.ts        # deterministic rule evaluation
        execution/
          jupiter.ts       # Jupiter execution (stub/dry-run)
        state/
          supabase.ts      # Supabase persistence layer
      .env.example
      package.json
      tsconfig.json
  supabase/
    config.toml
    migrations/
      001_initial_schema.sql
      002_positions_and_dryrun.sql
```
