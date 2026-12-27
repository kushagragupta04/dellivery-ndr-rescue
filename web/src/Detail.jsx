import { useState } from 'react';
import { api, useLive } from './api.js';
import { bookableDays, eventText, kindOf, LANGUAGE, REASON, stamp } from './labels.js';
import { Messages } from './Messages.jsx';

const WRITE = { pending: 'Waiting to send', sending: 'Sending', unknown: 'No answer yet, will resend', confirmed: 'Recorded', rejected: 'Refused', needs_human: 'Needs a person' };

export function Detail({ id, onClose, onChange }) {
  const { data, error, reload, set } = useLive(`/console/conversations/${id}`, 3000);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [text, setText] = useState('');
  const [tab, setTab] = useState('timeline');

  async function run(action, body = {}) {
    setBusy(action);
    setProblem('');
    try {
      set(await api(`/console/conversations/${id}/${action}`, body));
      onChange();
      return true;
    } catch (err) {
      setProblem(err.message);
      reload();
      return false;
    } finally { setBusy(''); }
  }
  if (!data) return <section className="detail placeholder"><p>{error?.message ?? 'Loading…'}</p></section>;
  const { conversation: c, shipment: s, messages, timeline, writes, model_calls: calls } = data;
  const human = c.handled_by === 'human';
  const optedOut = c.outcome === 'opt_out';

  return (
    <section className="detail" aria-label="Conversation">
      <header className="detail-head">
        <div><h2>{s.customer.name}</h2><p>{s.brand}, {s.items?.[0]?.name}, {c.awb}</p></div>
        <div className="actions">
          {human
            ? <button type="button" disabled={Boolean(busy)} onClick={() => run('release')}>Give back to bot</button>
            : <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => run('takeover')}>{busy === 'takeover' ? 'Taking over…' : 'Take over'}</button>}
          {(c.state !== 'closed' || c.needs_attention) && <button type="button" disabled={Boolean(busy)} onClick={() => run('resolve')}>Close chat</button>}
          <button type="button" className="close" onClick={onClose} aria-label="Close this panel">✕</button>
        </div>
      </header>
      {c.needs_attention && <p className="attention">{c.needs_attention}</p>}
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div className="detail-body">
        <div className="talk">
          <Messages messages={messages} side="desk" />
          {human && !optedOut && (
            <form className="composer" onSubmit={async (e) => { e.preventDefault(); if (await run('messages', { text })) setText(''); }}>
              <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} aria-label="Message to the customer" placeholder={`Write in ${LANGUAGE[c.language]}`} autoComplete="off" />
              <button className="primary" disabled={Boolean(busy) || !text.trim()}>Send</button>
            </form>
          )}
          {human && !optedOut && <Act busy={busy} onAct={(body) => run('actions', body)} />}
          {!human && <p className="hint">{optedOut ? 'This customer opted out and will not be messaged again.' : c.needs_attention ? 'This chat is waiting for your team. Take over to reply.' : c.state === 'closed' ? 'This chat is finished. Take over to write again.' : 'The bot is handling this chat. Take over to reply yourself.'}</p>}
        </div>
        <aside>
          <dl>
            <dt>Failed because</dt><dd>{REASON[s.reason_code]}: {s.courier_remark}</dd>
            <dt>Attempt</dt><dd>{s.attempt_no}, {stamp(s.attempted_at)}</dd>
            <dt>Payment</dt><dd>{s.payment_mode}, ₹{s.cod_amount}</dd>
            <dt>Address at failure</dt><dd>{[s.address.line1, s.address.city, s.address.pincode].filter(Boolean).join(', ')}</dd>
            <dt>Phone</dt><dd>{s.customer.phone}</dd>
          </dl>
          {writes.length > 0 && <><h3>Sent to the TMS</h3><ul className="writes">{writes.map((w) => (
            <li key={`${w.version}-${w.step}`}><b>{kindOf(w.kind)}</b> {w.payload.date ? `${w.payload.date}, ${w.payload.slot}` : ''}<br /><small>{WRITE[w.status]}, {w.attempts} {w.attempts === 1 ? 'try' : 'tries'}{w.last_error ? `, ${w.last_error}` : ''}</small></li>
          ))}</ul></>}
          <div className="tabs">
            <button type="button" aria-pressed={tab === 'timeline'} onClick={() => setTab('timeline')}>Timeline</button>
            <button type="button" aria-pressed={tab === 'ai'} onClick={() => setTab('ai')}>What the AI saw ({calls.length})</button>
          </div>
          {tab === 'timeline'
            ? <ol className="timeline">{timeline.map((e) => <li key={e.id}><time>{stamp(e.at)}</time>{eventText(e)}</li>)}</ol>
            : calls.length ? <ul className="calls">{calls.map((k) => <li key={k.at}><pre>{k.masked_prompt}</pre><small>{k.model}, {k.ms} ms, {k.ok ? 'used' : 'failed, rules used instead'}</small></li>)}</ul>
              : <p className="hint">Nothing was sent to an AI model. The rules read every message in this chat.</p>}
        </aside>
      </div>
    </section>
  );
}

function Act({ busy, onAct }) {
  const days = bookableDays();
  const [date, setDate] = useState(days[0].value);
  const [slot, setSlot] = useState('evening');
  const [sure, setSure] = useState(false);
  return (
    <div className="act">
      <select aria-label="Day" value={date} onChange={(e) => setDate(e.target.value)}>{days.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}</select>
      <select aria-label="Slot" value={slot} onChange={(e) => setSlot(e.target.value)}><option value="morning">Morning</option><option value="afternoon">Afternoon</option><option value="evening">Evening</option></select>
      <button type="button" disabled={Boolean(busy)} onClick={() => onAct({ kind: 'reattempt', date, slot })}>{busy === 'actions' ? 'Recording…' : 'Book delivery'}</button>
      <button type="button" className={sure ? 'danger' : ''} disabled={Boolean(busy)} onBlur={() => setSure(false)} onClick={() => { if (sure) onAct({ kind: 'rto' }); setSure(!sure); }}>{sure ? 'Press again to confirm the return' : 'Confirm return'}</button>
    </div>
  );
}
