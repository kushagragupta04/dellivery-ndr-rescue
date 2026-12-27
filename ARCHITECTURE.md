# Architecture

One Node.js service and one Postgres database. The service reads failed deliveries from the TMS, chats with customers, writes the outcome back, and serves the ops console.

```mermaid
flowchart LR
  TMS[(Dellivery TMS)]
  subgraph service [Node service]
    Poller[Poller<br/>jobs/poller.js]
    Conv[Conversations<br/>agent/conversations.js]
    Reader[Reader<br/>rules, then model]
    Decide[decide<br/>pure code]
    Outbox[Outbox worker<br/>the only TMS writer]
    Remind[Reminders]
    Desk[Desk actions]
  end
  DB[(Postgres)]
  Gemini[Gemini]
  Chat[Customer web chat] <--> Conv
  Eval[Eval hooks] <--> Conv
  Console[Ops console] <--> Desk
  TMS -- open NDRs, page by page --> Poller --> Conv
  Remind --> Conv
  Conv --> Reader --> Decide
  Reader -. masked text .-> Gemini
  Conv <--> DB
  Desk --> DB
  DB -- pending writes --> Outbox -- one key per decision --> TMS
```

## One message, step by step
1. A message arrives from the web chat or an eval hook. Both use the same code.
2. Messages in one chat are handled one at a time, so a double "yes" cannot race.
3. The **rules** read it (`agent/rules.js`). If they cannot tell what it means, and it cannot hold an address, a masked copy goes to **Gemini**, which returns labels only (`agent/model.js`).
4. **`decide()`** turns the labels into the next step. It has no database, network or model access, so the same input always gives the same answer.
5. The bot repeats the plan in full. Only a clear yes moves on. STOP is the one exception: it takes effect at once.
6. One database transaction saves the decision, the timeline events and the writes to send.
7. The **outbox worker** sends the writes. The reply goes back when they settle, or after 20 seconds with "still recording".

## Never booking twice
The TMS sometimes applies a write and then loses the response. So a timeout or a 5xx means **unknown**, never **failed**.

| What the TMS answers | What we do |
| --- | --- |
| 2xx | Confirmed |
| Timeout, dropped connection, 5xx | Send again with the **same** `Idempotency-Key` |
| 429 | Wait for `Retry-After`, then send again |
| 409, or no tries left | Read the shipment: if it shows the change, confirmed; if not, to the desk |
| 400, 422 | Not sent again; the customer is asked for another option, or the desk takes it |

- The key is a random id saved with the write **before** the first send, so it survives a restart.
- A change of mind is a new decision with a new key. The TMS silently ignores a new date sent with an old key.
- The database allows one row per chat, decision and step, so the same decision cannot be saved twice.

`test/lost-response.test.js` breaks 100 shipments in each of four ways and checks that each has exactly one re-attempt.

## Data model
```mermaid
erDiagram
  tenants ||--o{ shipments : "has"
  shipments ||--o{ conversations : "one per failed delivery"
  conversations ||--o{ messages : "contains"
  conversations ||--o{ outbox : "writes for each decision"
  conversations |o--o{ timeline : "events"
  conversations |o--o{ llm_calls : "model calls"
  outbox {
    uuid idempotency_key "made before the first send"
    int version "which decision"
    text status "pending, unknown, confirmed..."
  }
  conversations {
    text state
    text handled_by "bot or human"
    text needs_attention
  }
  shipments {
    text awb
    text reason_code
  }
```

| Table | Holds |
| --- | --- |
| `tenants` | One row per TMS key, encrypted, and how far the feed has been read |
| `shipments` | The latest NDR for each parcel |
| `conversations` | State, language, current draft, outcome, who is handling it, reminder time |
| `messages` | What the customer, bot and desk wrote |
| `timeline` | Every event for a parcel; a trigger blocks edits and deletes |
| `outbox` | TMS writes: key, status, attempts, last error |
| `opt_outs` | A keyed hash of each phone that said STOP |
| `pincodes` | Serviceability answers, kept for 7 days |
| `llm_calls` | The masked prompt, tokens and time of each model call |

**Chat states**

```mermaid
stateDiagram-v2
  [*] --> collecting: failed delivery found
  collecting --> awaiting_yes: plan is complete, read it back
  awaiting_yes --> collecting: customer says no
  awaiting_yes --> writing: clear yes
  collecting --> closed: STOP, sent to the TMS at once
  writing --> closed: TMS confirmed
  writing --> collecting: TMS refused, ask again
  writing --> handed_over: TMS never confirmed
  collecting --> handed_over: needs a person, or silent after one reminder
  handed_over --> collecting: desk gives it back
  handed_over --> closed: desk closes it
  closed --> [*]
```

This shows the main paths. STOP, a request for a person and silence work the same way in `awaiting_yes`. The desk can also take over or close a chat at other points, and a customer can write again after it closes.

## Rate limit
The TMS allows 30 requests a minute for each key. Each key has its own limiter: a burst of 5 and then 25 a minute, which can never pass 30 in any minute. Writes go first, then live chats, then the feed.

## Safety
| Rule | Where it is enforced |
| --- | --- |
| No phone, name or address to the model | `safety/mask.js`; messages that may hold an address are never sent |
| None in logs | `safety/log.js` is the only logger, and message text is never logged |
| No promises | Bot replies are fixed templates; desk messages pass `safety/promises.js` |
| STOP | Read before anything else, sent to the TMS, and checked before every message |
| Prompt injection | The model can only pick labels; code still checks the plan and waits for a yes |

## Trade-offs
| Choice | Gain | Cost |
| --- | --- | --- |
| Rules first, model second | Fast, nearly free, and works when the model is down | Rules need upkeep; odd phrasing depends on the model |
| Fixed replies, no AI-written text | Nothing can be promised by accident | Less natural small talk |
| Address messages never reach the model | Meets the legal rule | Unusual address formats depend on our parser |
| One process, with jobs inside | Simple to run, and a chat can wait for its write | One instance only: the limiter and the per-chat queue are in memory. To scale, move both to Postgres |
| Polling, no webhook | Nothing is missed | A new NDR can take about 6 minutes to be seen |
| Our own web chat | Works today without approval | Customers would really be on WhatsApp |

## Known limits
- **Test chats and opt-outs:** sandbox shipments share phone numbers. STOP in a demo or eval chat blocks that shipment. In customer chats it blocks the phone.
- **City check:** the TMS does not return a city for a pincode, so we only recognise the ten pilot cities.
- **Console login:** one shared account. A real desk needs a login per person.
