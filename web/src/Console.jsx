import { useEffect, useState } from 'react';
import { api, useLive } from './api.js';
import { Detail } from './Detail.jsx';
import { count, duration, LANGUAGE, percent, REASON, rupees, SOURCE, stamp, STATUS, statusOf } from './labels.js';

const KEYS = ['status', 'reason', 'language', 'brand', 'source', 'replied', 'q'];
const fromUrl = () => { const u = new URLSearchParams(window.location.search); return { ...Object.fromEntries(KEYS.map((k) => [k, u.get(k) ?? ''])), id: u.get('id') ?? '' }; };
const toQuery = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();

export function Console() {
  const me = useLive('/console/me', 60000);
  if (me.error?.status === 401) return <Login onDone={me.reload} />;
  if (!me.data) return <main className="notice"><p>{me.error ? me.error.message : 'Opening the console…'}</p></main>;
  return <Desk user={me.data.user} onLogout={async () => { await api('/console/logout', {}); window.location.reload(); }} />;
}

function Login({ onDone }) {
  const [problem, setProblem] = useState('');
  const [test, setTest] = useState({});
  useEffect(() => { api('/console/test-login').then(setTest).catch(() => {}); }, []);
  async function logIn(user, password) {
    try { await api('/console/login', { user, password }); onDone(); } catch (err) { setProblem(err.message); }
  }
  function submit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    logIn(form.get('user'), form.get('password'));
  }
  return (
    <main className="notice">
      <form className="panel login" onSubmit={submit}>
        <h1>NDR desk</h1>
        <label>User name<input name="user" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="primary">Log in</button>
        {problem && <p className="problem" role="alert">{problem}</p>}
        {test.password && (
          <div className="test-login">
            <p className="hint">Just testing? All data here is sandbox data.<br />User: <code>{test.user}</code><br />Password: <code>{test.password}</code></p>
            <button type="button" onClick={() => logIn(test.user, test.password)}>Use the test login</button>
          </div>
        )}
      </form>
    </main>
  );
}

function Desk({ user, onLogout }) {
  const [view, setView] = useState(fromUrl);
  const [page, setPage] = useState(1);
  const { id, ...filters } = view;
  const query = toQuery(filters);
  const list = useLive(`/console/conversations?${query}&page=${page}`);
  const metrics = useLive(`/console/metrics?${query}`, 10000);
  const options = useLive('/console/options', 60000);
  const health = useLive('/console/health', 10000);
  useEffect(() => { window.history.replaceState(null, '', `/console?${toQuery(view)}`); }, [view]);
  const change = (key, value) => { setPage(1); setView((v) => ({ ...v, [key]: value })); };
  const pick = (key, label, choices) => (
    <select aria-label={label} value={filters[key]} onChange={(e) => change(key, e.target.value)}>
      <option value="">{label}: all</option>
      {Object.entries(choices).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );
  const rows = list.data?.conversations ?? [];
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / (list.data?.perPage ?? 30)));
  const active = Object.values(filters).some(Boolean);

  return (
    <div className="desk">
      <header className="bar">
        <h1>NDR desk</h1>
        <p>{health.data?.synced_at ? `TMS feed last read ${stamp(health.data.synced_at)}` : 'TMS feed not read yet'}{health.data?.open_writes ? `, ${health.data.open_writes} updates still being recorded` : ''}</p>
        <span>{user}</span><button type="button" onClick={onLogout}>Log out</button>
      </header>
      {metrics.data && <Metrics m={metrics.data} onShow={(status) => change('status', status)} />}
      <div className="filters">
        {pick('status', 'Status', STATUS)}
        {pick('reason', 'Reason', REASON)}
        {pick('language', 'Language', LANGUAGE)}
        {pick('brand', 'Brand', Object.fromEntries((options.data?.brands ?? []).map((b) => [b, b])))}
        {pick('source', 'Source', SOURCE)}
        {pick('replied', 'Replied', { yes: 'Customer replied' })}
        <input type="search" aria-label="Search by AWB" placeholder="Search by AWB" value={filters.q} onChange={(e) => change('q', e.target.value)} />
        {active && <button type="button" onClick={() => { setPage(1); setView({ ...Object.fromEntries(KEYS.map((k) => [k, ''])), id }); }}>Clear filters</button>}
      </div>
      <div className={`split ${id ? 'has-detail' : ''}`}>
        <section className="list" aria-label="Conversations">
          <p className="list-count">{list.data ? `${count(list.data.total)} conversations` : 'Loading…'}</p>
          {list.error && <p className="problem">{list.error.message}</p>}
          <ul>
            {rows.map((c) => {
              const [label, tone] = statusOf(c);
              return (
                <li key={c.id}>
                  <button type="button" className={`row ${c.id === id ? 'on' : ''}`} aria-pressed={c.id === id} onClick={() => setView((v) => ({ ...v, id: c.id }))}>
                    <span className="row-top"><b>{c.customer ?? 'Customer'}</b><time>{stamp(c.updated_at)}</time></span>
                    <span className="row-sub">{c.brand}, {REASON[c.reason_code] ?? c.reason_code}, {LANGUAGE[c.language]}</span>
                    <span className="row-text">{c.last_role === 'customer' ? 'Customer: ' : ''}{c.last_text ?? 'No messages'}</span>
                    <span className="row-foot"><i className={`tag ${tone}`}>{label}</i>{c.needs_attention && <em>{c.needs_attention}</em>}{c.channel !== 'web' && <em>{SOURCE[c.channel]}</em>}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {list.data && !rows.length && <p className="empty">{active ? 'No conversations match these filters.' : 'No conversations yet. New failed deliveries appear here as the TMS feed is read.'}</p>}
          {pages > 1 && (
            <nav className="pager" aria-label="Pages">
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
              <span>{page} of {pages}</span>
              <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
            </nav>
          )}
        </section>
        {id ? <Detail key={id} id={id} onClose={() => setView((v) => ({ ...v, id: '' }))} onChange={() => { list.reload(); metrics.reload(); }} />
          : <section className="detail placeholder"><p>Choose a conversation to read it, see its timeline or take it over.</p></section>}
      </div>
    </div>
  );
}

function Metrics({ m, onShow }) {
  const tiles = [
    ['Contacted', count(m.contacted), `${count(m.replied)} replied`],
    ['Resolved', count(m.resolved), `${count(m.returned)} returns, ${count(m.opted_out)} opt-outs`],
    ['Rescued', percent(m.rescued_of_contacted), `${count(m.rescued)} fixed, ${percent(m.rescued_of_replied)} of those who replied`],
    ['Median time to resolve', duration(m.median_resolve_s), 'From our first message. Target: under 2 h'],
    ['Failed attempt to first message', duration(m.median_contact_s), `Median, including old backlog. ${count(m.contacted_in_30m)} within 30 min`],
    ['AI cost per rescue', rupees(m.cost_per_rescue_inr), `Limit ₹10. Hosting so far ₹${m.cost_inr.hosting.toFixed(0)}`],
  ];
  return (
    <section className="metrics" aria-label="Results">
      {tiles.map(([label, value, note]) => <div key={label}><p>{label}</p><strong>{value}</strong><small>{note}</small></div>)}
      <button type="button" className={m.needs_attention ? 'hot' : ''} onClick={() => onShow('attention')}><p>Needs attention</p><strong>{count(m.needs_attention)}</strong><small>Show these</small></button>
      <button type="button" onClick={() => onShow('no_reply')}><p>No reply</p><strong>{count(m.no_reply)}</strong><small>Silent after one reminder. Show these</small></button>
    </section>
  );
}
