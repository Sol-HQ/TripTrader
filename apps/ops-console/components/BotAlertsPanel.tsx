'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Bot Alerts — system/operational log for the trading bot engine.
 * Trade executions, rule-engine errors, mode changes, incident_log events,
 * connection status, API errors. NOT personal price alerts.
 */

export interface BotLogEntry {
  id: number;
  ts: number;
  level: 'info' | 'warn' | 'error' | 'trade' | 'system';
  source: string;
  message: string;
}

interface Props {
  entries: BotLogEntry[];
  onClear: () => void;
}

const LEVEL_CLASSES: Record<string, string> = {
  info: 'bot-log-info',
  warn: 'bot-log-warn',
  error: 'bot-log-error',
  trade: 'bot-log-trade',
  system: 'bot-log-system',
};

const LEVEL_LABELS: Record<string, string> = {
  info: 'INFO',
  warn: 'WARN',
  error: 'ERR',
  trade: 'TRADE',
  system: 'SYS',
};

type FilterLevel = 'all' | 'info' | 'warn' | 'error' | 'trade' | 'system';

export default function BotAlertsPanel({ entries, onClear }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<FilterLevel>('all');

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [entries.length]);

  const filtered = filter === 'all' ? entries : entries.filter((e) => e.level === filter);
  const errorCount = entries.filter((e) => e.level === 'error').length;
  const tradeCount = entries.filter((e) => e.level === 'trade').length;

  return (
    <div className="bot-alerts-panel">
      <div className="bot-alerts-header">
        <span className="bot-alerts-title">
          Bot System Log
          {errorCount > 0 && (
            <span className="bot-alerts-error-count">{errorCount} err</span>
          )}
          {tradeCount > 0 && (
            <span className="bot-alerts-trade-count">{tradeCount} trades</span>
          )}
        </span>
        <div className="bot-alerts-filters">
          {(['all', 'trade', 'error', 'warn', 'info', 'system'] as FilterLevel[]).map((f) => (
            <button
              key={f}
              className={`bot-filter-btn ${filter === f ? 'active' : ''}`}
              onClick={() => setFilter(f)}
            >
              {f === 'all' ? 'All' : f.toUpperCase()}
            </button>
          ))}
          {entries.length > 0 && (
            <button className="autopilot-btn" onClick={onClear}>Clear</button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <span>{filter === 'all' ? 'No bot activity yet' : `No ${filter} entries`}</span>
          <span className="rule-hint-text">Bot system events, trade executions, and errors appear here</span>
        </div>
      ) : (
        <div className="bot-alerts-list">
          {filtered.map((e) => {
            const time = new Date(e.ts).toLocaleTimeString('en-US', {
              hour12: false,
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });

            return (
              <div className={`bot-log-entry ${LEVEL_CLASSES[e.level] ?? ''}`} key={e.id}>
                <span className="bot-log-time">{time}</span>
                <span className={`bot-log-level ${LEVEL_CLASSES[e.level] ?? ''}`}>
                  {LEVEL_LABELS[e.level] ?? e.level}
                </span>
                <span className="bot-log-source">{e.source}</span>
                <span className="bot-log-msg">{e.message}</span>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>
      )}
    </div>
  );
}
