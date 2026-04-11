'use client';

import { useEffect, useRef } from 'react';

export interface LogEntry {
  time: string;
  source: string;
  msg: string;
}

interface Props {
  logs: LogEntry[];
}

function sourceClass(src: string): string {
  if (src.includes('helius')) return 'helius';
  if (src.includes('jupiter')) return 'jupiter';
  if (src.includes('rule')) return 'rule';
  if (src.includes('alert')) return 'alert';
  if (src.includes('error')) return 'error';
  return '';
}

export default function EventLog({ logs }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs.length]);

  return (
    <div className="event-log">
      {logs.length === 0 ? (
        <div className="empty-state">Waiting for events...</div>
      ) : (
        logs.map((l, i) => (
          <div className="log-entry" key={i}>
            <span className="log-time">{l.time}</span>
            <span className={`log-source ${sourceClass(l.source)}`}>{l.source}</span>
            <span className="log-msg">{l.msg}</span>
          </div>
        ))
      )}
      <div ref={bottomRef} />
    </div>
  );
}
