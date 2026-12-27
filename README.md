# Dellivery NDR Rescue

When a delivery fails, this agent messages the customer in English, Hindi, Hinglish or Tamil, agrees a fix, and records it in Dellivery's transport system (TMS) without booking twice. The NDR desk watches every chat in a console and can take over.

**Live link:** https://dellivery-ndr-rescue.azurewebsites.net

## See it working
Real chats on the live site, with sandbox customers.

| Hinglish: new delivery slot | English: address fix | Tamil: return to seller |
| --- | --- | --- |
| <img src="docs/images/chat-hinglish.png" width="260" alt="Hinglish chat: the customer asks for tomorrow evening, the bot repeats the date, the customer says haan, and the delivery is booked"> | <img src="docs/images/chat-english.png" width="260" alt="English chat: the customer corrects the flat number, the bot reads the address back, and saves it after a yes"> | <img src="docs/images/chat-tamil.png" width="260" alt="Tamil chat: the customer refuses the parcel, the bot confirms the return, and records it after a yes"> |

**The desk sees every chat.** This is the Hinglish chat above, with what was sent to the TMS and its full timeline. The phone number is masked.

![Ops console with results across the top, the list of chats on the left, and one open chat with its TMS write and timeline](docs/images/console-chat.png)

**A person can take over, but still cannot promise money.** The bot goes silent, and the message "You get 10% off" is blocked.

![Console after a takeover, showing the blocked message](docs/images/console-takeover.png)

## Test logins
| Page | Login |
| --- | --- |
| Customer chat: `/` | None. Pick a failure reason and a language |
| Ops console: `/console` | Press **Use the test login**, or enter user `desk`, password `rescue-demo-2026` |

All shipments and customers are sandbox data. About 40 of the console chats were answered by simulated customers (`npm run seed:demo`), so the metrics have something to show; they are not real rescues.

## Try it in two minutes
1. On the home page, choose **Not reachable** and open the chat.
2. Write `kal shaam ko bhej do`, check the date it repeats, then write `haan`.
3. Open the console, press **Use the test login**, pick that chat and read its timeline.
4. Press **Take over**, and try sending `You get 10% off`. It is blocked.

## How it works
**The system:** one Node service, one database. Code makes every decision; the AI model only labels messages the rules cannot read.

```mermaid
flowchart TB
  Customer([Customer]) <--> Bot
  Desk([NDR desk]) <--> Console
  subgraph service [Node service on Azure]
    Poller[Poller<br/>finds failed deliveries]
    Bot[Chat<br/>4 languages]
    Rules[Rules<br/>read the message]
    Decide[decide<br/>picks the next step]
    Console[Ops console<br/>watch, take over]
    Outbox[Outbox worker<br/>the only TMS writer]
  end
  Gemini[Gemini<br/>labels only]
  DB[(Postgres)]
  TMS[(Dellivery TMS)]
  TMS -- failed deliveries --> Poller --> Bot
  Bot --> Rules --> Decide
  Rules -. "masked text, only if unsure" .-> Gemini
  Decide -- "decision + write, saved together" --> DB
  Console <--> DB
  DB --> Outbox -- one key per decision --> TMS
```

**One rescue, even when the TMS loses its answer:** the same key is sent again, so the delivery is booked once.

```mermaid
sequenceDiagram
  autonumber
  actor C as Customer
  participant B as Agent
  participant D as Postgres
  participant O as Outbox worker
  participant T as Dellivery TMS
  T->>B: Failed delivery: not reachable
  B->>C: Which day and time suit you?
  C->>B: kal shaam ko bhej do
  B->>C: Monday 28 December, evening. Is this right?
  C->>B: haan
  B->>D: Save decision, timeline and write (key K1)
  O->>D: Pick up the write
  O->>T: Book it, key K1
  T--xO: Booked, but the answer is lost
  Note over O: No answer means unknown, not failed
  O->>T: Send again, same key K1
  T->>O: Same booking, no second one
  O->>D: Mark confirmed
  B->>C: Done. Your delivery is booked.
```

[ARCHITECTURE.md](ARCHITECTURE.md) has the detailed diagram, chat states, data model and trade-offs.

## Run it locally
Needs Node 22 or newer. No database to install: without `DATABASE_URL` it uses a local file database.

```bash
npm ci
cp .env.example .env
node scripts/create-tenant.mjs   # makes a TMS sandbox key and saves it in .env
# In .env, set APP_SECRET (openssl rand -hex 32) and CONSOLE_PASSWORD
npm run build
npm run dev                      # http://localhost:3000
```

The sandbox sometimes fails for minutes at a time. If making a key fails, run that line again. `.env.example` explains every setting.

| Command | What it does |
| --- | --- |
| `npm test` | All tests, on a fake TMS that loses responses |
| `npm run eval` | The 300 sample chats, with accuracy and ₹ cost per rescue |
| `npm run eval:hard` | 148 harder chats |
| `npm run seed:demo` | Plays simulated customers into a running server |
| `scripts/deploy-azure.sh` | Creates the Azure resources and deploys |

To deploy, sign in with `az login` and create `.env.production` with `TMS_BASE_URL`, `TMS_API_KEY`, a new `APP_SECRET`, `CONSOLE_USER`, `CONSOLE_PASSWORD`, `EVAL_HOOKS_ENABLED=true` and `GEMINI_API_KEY`. Add `SHOW_TEST_LOGIN=true` only for a public demo.

## Test hooks
On when `EVAL_HOOKS_ENABLED=true`.

```
POST /api/eval/conversations                 {"awb", "tms_api_key"}  → {"conversation_id", "messages": [{"text"}]}
POST /api/eval/conversations/{id}/messages   {"text"}                → {"messages": [{"text"}]}
```

The second call answers once the TMS write has settled, or after 20 seconds with "still recording" while it carries on in the background.

## Feature status
| | Requirement | Status |
| --- | --- | --- |
| M1 | Discovery note | Done: [docs/discovery.md](docs/discovery.md) |
| M2 | TMS client: retries, rate limit, pagination, idempotent writes | Done |
| M3 | Agent: five reasons, four languages, read-back, one reminder, polite close | Done |
| M4 | Write-back and per-shipment timeline | Done |
| M5 | Ops console: filters, chat view, takeover, metrics, separate queues for urgent chats and silent customers | Done |
| M6 | PII masking, no promises, STOP | Done |
| G1 | Eval harness and ₹ cost per rescue | Done |
| G2 | Per-brand tone, allowed actions and languages | Done: `config/brands/`. Dellivery gave no brand rules, so the tones are our examples and no real brand is restricted |
| Bonus | Pincode serviceability check | Done |
| Bonus | Replies in Hindi and Tamil script | Done; not yet reviewed by a native speaker |
| Bonus | Outbound voice call | Not built |

## Results
| Chats | Correct outcome in the TMS |
| --- | --- |
| 300 supplied samples, every third write response lost | 300 |
| 72 harder chats, first run | 53 |
| 44 new chats, first run after fixes | 36 |
| 32 more new chats, first run after more fixes | 27 |
| All 148 harder chats, now | 148 |

These runs use the rules alone, with the AI model off. With Gemini on, the 300 samples and the 148 harder chats also all pass; it was called 13 times. The first-run scores, 82% and 84%, are the honest guide to unseen messages: the rules were later fixed for every miss. We wrote the harder chats ourselves, so real customers will find new gaps.

**Cost:** about ₹3.17 per rescue at 1,000 rescues a month, and ₹10.56 at 300. That is nearly all hosting: $35.20 a month at Azure list prices for India South Central, before tax, at an assumed ₹90 to the dollar (`config/costs.json`). Real WhatsApp messages would add to it.

## AI usage log
| Tool | Used for |
| --- | --- |
| Claude Code (Anthropic) | Helping with the design and build plan, writing most of the code, tests and documents, and testing against the live sandbox |
| Gemini 3.5 Flash-Lite | In the product: labels messages the rules cannot read. Optional |

The author brought the initial design document, chose the stack, hosting and scope, and approved the build plan before any code was written. The author has reviewed the code.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and [docs/tms-findings.md](docs/tms-findings.md) for how the sandbox really behaves.
