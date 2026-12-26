import { useEffect, useRef } from 'react';
import { time } from './labels.js';

/** The message list. `side` is whose screen this is: their own messages sit on the right. */
export function Messages({ messages, side, children }) {
  const box = useRef(null);
  useEffect(() => { box.current.scrollTop = box.current.scrollHeight; }, [messages.length, children]);
  const mine = (role) => (side === 'customer') === (role === 'customer');
  const who = { bot: 'Bot', human: 'Dellivery team', customer: 'Customer' };
  return (
    <div className="messages" ref={box} role="log" aria-live="polite" tabIndex={0} aria-label="Messages">
      {messages.map((m) => (
        <div key={m.id} className={`bubble ${mine(m.role) ? 'mine' : ''} ${m.role}`}>
          {(side === 'desk' || m.role === 'human') && <b className="who">{who[m.role]}</b>}
          <span>{m.text}</span>
          <time>{time(m.at)}</time>
        </div>
      ))}
      {children}
    </div>
  );
}
