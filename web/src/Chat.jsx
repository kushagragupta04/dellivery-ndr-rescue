import { useState } from 'react';
import { api, useLive } from './api.js';
import { Messages } from './Messages.jsx';

const QUICK = {
  en: ['Tomorrow evening', 'Yes', 'No', 'STOP'],
  hi: ['कल शाम को', 'हाँ', 'नहीं', 'STOP'],
  hinglish: ['Kal shaam ko', 'Haan', 'Nahi', 'STOP'],
  ta: ['நாளை மாலை', 'ஆம்', 'இல்லை', 'STOP'],
};

export function Chat({ id }) {
  const { data: chat, error, reload } = useLive(`/chat/${id}`, 3000);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(null);
  const [problem, setProblem] = useState('');

  async function send(value) {
    const message = value.trim();
    if (!message || sending) return;
    setSending(message);
    setText('');
    setProblem('');
    try {
      await api(`/chat/${id}/messages`, { text: message });
      await reload();
    } catch (err) {
      setProblem(err.message);
      setText(message);
      await reload();
    }
    setSending(null);
  }

  if (!chat) return <main className="notice">{error ? <><h1>{error.message}</h1><a href="/">Go to the home page</a></> : <p>Opening your chat…</p>}</main>;
  const arrived = sending && chat.messages.findLast((m) => m.role === 'customer')?.text === sending;
  return (
    <main className="phone">
      <header className="chat-head">
        <span className="avatar" aria-hidden="true">D</span>
        <div><h1>Dellivery</h1><p>{chat.brand} order, {chat.item}, ending {chat.awb_end}</p></div>
      </header>
      <Messages messages={chat.messages} side="customer">
        {sending && !arrived && <div className="bubble mine customer"><span>{sending}</span></div>}
        {sending && <div className="bubble typing">{chat.handled_by === 'human' ? 'Sending…' : 'Dellivery is typing…'}</div>}
        {!chat.messages.length && <p className="hint">We do not message customers who opted out.</p>}
      </Messages>
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div className="quick">
        {QUICK[chat.language].map((q) => <button key={q} type="button" disabled={Boolean(sending)} onClick={() => send(q)}>{q}</button>)}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} aria-label="Your message" placeholder="Type a message" autoComplete="off" />
        <button className="primary" disabled={Boolean(sending) || !text.trim()}>Send</button>
      </form>
    </main>
  );
}
