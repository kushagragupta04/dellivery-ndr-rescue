import { useState } from 'react';
import { api } from './api.js';
import { REASON } from './labels.js';

export function Home() {
  const [reason, setReason] = useState('CUSTOMER_NOT_REACHABLE');
  const [language, setLanguage] = useState('en');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  async function start(e) {
    e.preventDefault();
    setBusy(true);
    setProblem('');
    try {
      const { id } = await api('/demo', { reason, language });
      window.location.href = `/chat/${id}`;
    } catch (err) {
      setProblem(err.message);
      setBusy(false);
    }
  }
  return (
    <main className="home">
      <h1>Dellivery NDR Rescue</h1>
      <p className="lead">When a delivery fails, this agent messages the customer in their language, agrees a fix, and records it in Dellivery’s transport system once.</p>
      <div className="home-grid">
        <form className="panel" onSubmit={start}>
          <h2>Try it as a customer</h2>
          <p>Creates a new failed delivery in the TMS sandbox and opens its chat.</p>
          <label>Why the delivery failed
            <select value={reason} onChange={(e) => setReason(e.target.value)}>{Object.entries(REASON).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </label>
          <label>Customer’s language
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              <option value="en">English</option><option value="hi">Hindi</option><option value="ta">Tamil</option>
            </select>
          </label>
          <button className="primary" disabled={busy}>{busy ? 'Creating the delivery…' : 'Open the chat'}</button>
          {problem && <p className="problem" role="alert">{problem}</p>}
          <p className="hint">You can switch to English, Hindi, Hinglish or Tamil in the chat at any time.</p>
        </form>
        <section className="panel">
          <h2>Work as the NDR desk</h2>
          <p>See every conversation, take one over, and check how many deliveries were rescued.</p>
          <a className="button" href="/console">Open the console</a>
          <p className="hint">The login page has a test login you can use.</p>
        </section>
      </div>
      <p className="hint">All shipments and customers here are sandbox data.</p>
    </main>
  );
}
