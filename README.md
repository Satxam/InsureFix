<p align="center">
  <img src="web/brand/logo.svg" alt="insurefix" width="220">
</p>

<p align="center"><b>Talk to your insurance policy. In Hindi, English or Hinglish.</b></p>

Insurance policies are pages of fine print, and the answer you need is usually
one line buried somewhere in the middle. InsureFix lets you upload the PDF and
just *ask*: "रूम रेंट की लिमिट कितनी है?", "Is knee surgery covered?". A voice
assistant answers from **your** document and shows you the page it came from.

<p align="center">
  <img src="docs/screenshots/03-card-and-evidence.jpg" alt="Policy summary card with page-cited points, and the passages behind each answer" width="760">
</p>

## What you get

- **A real conversation.** Press *Start talking* and ask in your own words, in
  the language you think in.
- **A one-glance summary.** While you talk, the assistant fills in what's
  covered, what isn't, the key numbers and what to watch out for.
- **Proof for every answer.** Each point carries a page number, and the exact
  lines from your policy are one tap away.
- **Nothing kept.** Your PDF stays in memory for that one session and is deleted
  when the call ends, when you press *Delete now*, or after 30 minutes.

<table>
  <tr>
    <td width="38%"><img src="docs/screenshots/01-upload.jpg" alt="Upload screen"></td>
    <td width="38%"><img src="docs/screenshots/02-ready.jpg" alt="Ready to talk"></td>
    <td width="24%"><img src="docs/screenshots/04-mobile.jpg" alt="Phone layout"></td>
  </tr>
  <tr>
    <td align="center">Drop in a PDF</td>
    <td align="center">Start talking</td>
    <td align="center">Works on phones too</td>
  </tr>
</table>

<sub>Screenshots of the running app with an 18-page health policy. The summary
card above was filled by sending real tool calls from a script, not a voice call.</sub>

## How it works

<p align="center">
  <img src="docs/architecture.svg" alt="Browser, Node.js server and Bolna cloud, with the requests between them" width="100%">
</p>

1. The browser uploads the PDF. The **Node.js** server reads its text, splits it
   into passages and builds a search index, all in memory.
2. *Start talking* opens a voice call with **[Bolna](https://bolna.ai)**, which
   handles speech-to-text, the language model and text-to-speech.
3. When the model needs facts, it calls our server: `search_policy` returns the
   matching passages, and `add_card_item` adds one point to the summary card.
4. The page updates live over server-sent events. When the call ends, Bolna's
   webhook tells the server, and the session is deleted.

**Why answers can be trusted.** The server checks every card point against the
document before it's shown: its quote has to appear on the cited page or the
one next to it. If the model makes something up, it's rejected and never
reaches the screen.

**Why your document stays private.** It never goes into Bolna's knowledge base,
which is shared per agent. Each session gets its own index on our server, and
every lookup is tied to that session's id.

## Run it locally

Requires Node.js 20+.

```bash
npm install
cp .env.example .env
npm test     # 31 tests
npm start    # http://localhost:3000
```

Uploading and reading a policy works straight away. Voice needs a Bolna account
and a public HTTPS URL; see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#running-with-voice).

## Where it stands

| | |
|---|---|
| **Working, tested on live calls** | Upload and search; Bolna voice calls; the agent looking things up in your policy; deleting the session when the call ends |
| **Built, needs one live call to confirm** | The agent filling the summary card point by point; removing Bolna's "Just give me a moment" filler; ending the call when you say goodbye |
| **Not yet** | Scanned PDFs (no OCR); a formal acceptance test run; testing on more than one real policy; a public deployment (runs locally behind a tunnel) |

## Built with

[Node.js](https://nodejs.org) · [Express](https://expressjs.com) ·
[pdf.js](https://mozilla.github.io/pdf.js/) · [MiniSearch](https://lucaong.github.io/minisearch/) ·
[Bolna](https://bolna.ai) voice agents. The web page is plain HTML, CSS and
JavaScript, with no build step.

## More

[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) covers voice setup, scripts, the HTTP
API, privacy and security, known limitations, the project layout and what the
tests cover.
