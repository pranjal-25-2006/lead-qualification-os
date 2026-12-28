# Foyer

An AI lead qualification system. It answers new enquiries, finds out whether they are worth a visit, books the good ones and follows up with the quiet ones. You watch, and step in when you want to.

The demo business is a fictional kitchen studio, and every person in the demo data is invented.

## Run it

Needs Node 22.13 or newer.

```bash
npm install
npm start
```

- Team app: http://127.0.0.1:4300
- What a customer sees: http://127.0.0.1:4300/chat.html

It works straight away with a scripted agent. To have Claude hold the conversations:

```bash
ANTHROPIC_API_KEY=your-key npm start
```

## What it does

| Part | How it works |
|---|---|
| Conversations | One inbox for website, WhatsApp, Instagram, SMS and email leads. Take over from the agent at any moment. |
| Qualification | Five questions, each worth points. Every answer keeps the customer's own words as evidence. |
| Bookings | Open times go to qualified leads only. Customers can move or cancel a visit by chatting. |
| Follow-ups | Three messages when someone goes quiet, a later check-in, and a reminder before each visit. Never at night, and never after "stop". |
| Playbook | Change questions, points, areas and wording. See which current leads would pass before you save. |
| CRM | Search, stages, notes, corrections, import and CSV download, plus a funnel report. |

## Design decisions

**The model talks, code decides.** Claude has six tools and no other way to change anything. It never sets the score: it records answers, and [`score.js`](public/core/score.js) does the arithmetic. [`tools.js`](public/core/tools.js) refuses to book an unqualified lead, and refuses an answer whose quote is not in the customer's messages. A persuasive customer cannot talk the agent past those checks.

**One engine, two homes.** [`public/core`](public/core) has no dependencies and runs unchanged in Node and in the browser. The server adds the database, sign-in and real channels. Hosting `public/` on any static host gives a demo that needs no server.

**It fails visibly.** If Claude cannot answer, the scripted agent replies and the conversation says so. If a message cannot be delivered, the lead is flagged. After a restart, unanswered messages are picked up again.

```
customer ─ chat page or signed webhook ─┐
                                        ├─ Workspace (public/core) ─ agent (Claude or scripted) ─ tools ─ score, calendar
team ───── browser app ─ commands API ──┘        │
                                                 ├─ SQLite (server/database.js)
                                                 └─ outgoing webhook (server/deliver.js)
```

## Settings

| Variable | Meaning |
|---|---|
| `ANTHROPIC_API_KEY` | Turns on the Claude agent |
| `AGENT` | `claude` or `scripted`, to choose one yourself |
| `CLAUDE_MODEL` | Default `claude-opus-5-6` |
| `ADMIN_PASSWORD` | Team sign-in. Required, with at least 10 characters, when `HOST` is not local |
| `HOST`, `PORT` | Default `127.0.0.1` and `4300` |
| `DATABASE_FILE` | Default `data/foyer.db` |
| `DEMO` | `0` starts empty and removes the demo clock and "Write as the customer" |
| `WEBHOOK_SECRET` | Signs webhooks in both directions |
| `OUTBOUND_WEBHOOK_URL` | Where to post outgoing messages. Without it, messages are simulated |
| `TRUST_PROXY` | `1` when behind one HTTPS proxy that sets `X-Forwarded-For` and `X-Forwarded-Proto` |
| `TZ` | Time zone for visits and sending hours, such as `America/Toronto` |

With Docker:

```bash
docker build -t foyer .
docker run -p 4300:4300 -e ADMIN_PASSWORD=choose-a-long-one -e TZ=America/Toronto -v foyer-data:/app/data foyer
```

## Connecting real channels

There is no built-in WhatsApp, SMS or Instagram integration. Foyer speaks signed webhooks, so a provider or an automation tool such as n8n sits in between.

Incoming: `POST /hooks/inbound` with `{"id", "from", "name", "channel", "text"}`. Outgoing messages arrive at your URL as `{"id", "to", "name", "channel", "text"}`. Both carry `x-foyer-timestamp` (milliseconds) and `x-foyer-signature`, the hex HMAC-SHA256 of `<timestamp>.<body>` with your secret. Signatures expire after five minutes and repeated ids are ignored.

## Tests

```bash
npm test
```

They cover reading answers, scoring, double bookings, follow-up timing, opt-outs, takeover, persistence, sign-in, webhooks and the Claude tool loop (against a local stand-in for the API, so no key is needed).

## Limits

- One server process and one shared team password. Several servers or user accounts would need a different store and sign-in.
- The scripted agent understands common English phrasing only. Claude handles the rest.
- Visit times use the server's time zone, and the browser shows them in its own.
