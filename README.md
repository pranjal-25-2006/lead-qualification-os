# Foyer

An AI lead qualification system. It answers new enquiries, finds out whether they are worth a visit, books the good ones and follows up with the quiet ones. You watch, and step in when you want to.

The demo business is a fictional kitchen studio, and every person in the demo data is invented.

**[Try it live](https://foyer-leads.vercel.app)**: it opens on the dashboard, no password. The data is wiped and made again each day.

![Dashboard with charts of enquiries, budget and busy hours](docs/dashboard.png)

| Inbox | Pipeline | Agent rules |
|---|---|---|
| ![Inbox with a scored conversation](docs/inbox.png) | ![Pipeline board](docs/board.png) | ![How the agent works and its rules](docs/agent.png) |

## Run it

Needs Node 22.13 or newer and a free [Neon](https://neon.com) Postgres database. No AI key is needed.

```bash
npm install
cp .env.example .env   # then paste your Neon connection string into .env
npm start
```

The first start creates the tables and the demo leads. Everything lives in a schema called `foyer`, so the same Neon database can hold other projects.

- Team app: http://127.0.0.1:4300
- What a customer sees: http://127.0.0.1:4300/chat.html

The agent that holds the conversations is written in code: it reads budgets, dates, places and choices from ordinary messages, and needs no AI service. If you ever want Claude to hold them instead, set `ANTHROPIC_API_KEY`. Everything else stays the same.

## What it does

| Part | How it works |
|---|---|
| Dashboard | Enquiries by outcome, the path from enquiry to sale, qualified budget, busy hours, channels and reasons people drop out. Filter by period and channel, hover for detail, or switch a chart to its numbers. |
| Conversations | One inbox for website, WhatsApp, Instagram, SMS and email leads. Take over from the agent at any moment. |
| Qualification | Five questions, each worth points. Every answer keeps the customer's own words as evidence. |
| Bookings | Open times go to qualified leads only. Customers can move or cancel a visit by chatting. |
| Follow-ups | Three messages when someone goes quiet, a later check-in, and a reminder before each visit. Never at night, and never after "stop". |
| Agent rules | Change questions, points, areas and wording. Drag the pass mark and see who would qualify before you save. |
| CRM | Lead table and drag-and-drop pipeline board, search, stages, notes, corrections, won and lost visits, import and CSV download. |
| Website chat | One line of code puts the chat bubble on any website: `<script src="https://your-foyer-address/widget.js" async></script>` |

## Design decisions

**Safe with a database that sleeps.** Neon pauses when idle, so the server works from memory and stores every change with one call that is saved whole or not at all, so a distant database adds one round trip and not a dozen. A dropped connection is retried and nothing is lost. A message is stored before it is sent, and a newly started server locks out an older one, so two can never overwrite each other. See [`database.js`](server/database.js).

**The agent talks, the rules decide.** The scripted agent and Claude share six tools and have no other way to change anything. Neither sets the score: they record answers, and [`score.js`](public/core/score.js) does the arithmetic. [`tools.js`](public/core/tools.js) refuses to book an unqualified lead, and refuses an answer whose quote is not in the customer's messages. A persuasive customer cannot talk the agent past those checks.

**One engine, two homes.** [`public/core`](public/core) has no dependencies and runs unchanged in Node and in the browser. The server adds the database, sign-in and real channels. Hosting `public/` on any static host gives a demo that needs no server.

**It fails visibly.** If Claude cannot answer, the scripted agent replies and the conversation says so. If a message cannot be delivered, the lead is flagged. After a restart, unanswered messages are picked up again.

```
customer ─ chat page or signed webhook ─┐
                                        ├─ Workspace (public/core) ─ agent (Claude or scripted) ─ tools ─ score, calendar
team ───── browser app ─ commands API ──┘        │
                                                 ├─ Neon Postgres (server/database.js)
                                                 └─ outgoing webhook (server/deliver.js)
```

## Settings

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | Your Neon connection string. Required |
| `DATABASE_SCHEMA` | Default `foyer` |
| `ANTHROPIC_API_KEY` | Optional. Turns on the Claude agent |
| `AGENT` | `claude` or `scripted`, to choose one yourself |
| `CLAUDE_MODEL` | Default `claude-opus-5-6` |
| `ADMIN_PASSWORD` | Team sign-in. Required, with at least 10 characters, when `HOST` is not local |
| `HOST`, `PORT` | Default `127.0.0.1` and `4300` |
| `DEMO` | `0` starts empty and removes the demo clock and "Write as the customer" |
| `WEBHOOK_SECRET` | Signs webhooks in both directions |
| `OUTBOUND_WEBHOOK_URL` | Where to post outgoing messages. Without it, messages are simulated |
| `TRUST_PROXY` | `1` when behind one HTTPS proxy that sets `X-Forwarded-For` and `X-Forwarded-Proto` |
| `TZ` | Time zone for visits and sending hours, such as `America/Toronto` |

With Docker:

```bash
docker build -t foyer .
docker run -p 4300:4300 -e DATABASE_URL=your-neon-string -e ADMIN_PASSWORD=choose-a-long-one -e TZ=America/Toronto foyer
```

## Connecting real channels

There is no built-in WhatsApp, SMS or Instagram integration. Foyer speaks signed webhooks, so a provider or an automation tool such as n8n sits in between.

Incoming: `POST /hooks/inbound` with `{"id", "from", "name", "channel", "text"}`. Outgoing messages arrive at your URL as `{"id", "to", "name", "channel", "text"}`. Both carry `x-foyer-timestamp` (milliseconds) and `x-foyer-signature`, the hex HMAC-SHA256 of `<timestamp>.<body>` with your secret. Signatures expire after five minutes and repeated ids are ignored.

## Tests

```bash
npm test
```

The server tests need a Postgres to work in, by default `postgres://postgres:postgres@127.0.0.1:5432/postgres`. Set `TEST_DATABASE_URL` to use another. Each test makes its own schema and removes it.

They cover reading answers, scoring, double bookings, follow-up timing, opt-outs, takeover, storage, dropped connections, sign-in, webhooks and the Claude tool loop (against a local stand-in for the API, so no key is needed).

## The public demo on Vercel

1. Import this repository at [vercel.com/new](https://vercel.com/new). `vercel.json` sets the build, so leave the settings as they are.
2. In the project, open Storage and create a new Neon database in Singapore. That adds `DATABASE_URL`.
3. Redeploy.

Visitors walk straight in and all share one workspace. The first visit of each day **wipes the database** and puts the demo back, so never point this build at a database you want to keep. A function has no memory that others can see, so [`shared.js`](server/shared.js) reloads when another copy has changed something and makes changes one at a time. Screens show the business's own time zone (Toronto) wherever the visitor is.

`npm run build:vercel` makes the build and [`server/vercel.js`](server/vercel.js) is the function. The normal server doesn't use either.

## Limits

- One server process and one shared team password. Several servers or user accounts would need a different store and sign-in.
- The scripted agent understands common English phrasing only. When it cannot follow, it asks again, then hands over to a person.
- Visit times use the server's time zone, and the browser shows them in its own.
