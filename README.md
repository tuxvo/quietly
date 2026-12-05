# Quietly (placeholder name)

**Version 1.0.0**

A private, dark guide to going no contact. You say who you're stepping away from (an ex, a parent, a friend or someone else), answer a few
questions, and get a step-by-step plan for that situation. It also has a Pause timer for when you're about to message them, a Decode
helper for when they message you, a private journal, a safety plan and a list of sources.

It's plain HTML, CSS and JavaScript, with the guide written as JSON. No server, no database, no accounts. The whole site is one file that
any free host can serve.

https://quietly.arlokatyal.workers.dev/

## Use it

Open `dist/index.html` in a browser. That one file is the whole site: styles, scripts, guide text and icon.

## Put it online for free

Anything that can serve one file will work (Cloudflare, GitHub Pages, Netlify and so on). Here's Cloudflare.

**Option A: upload the file (recommended).** Cloudflare calls this "Direct Upload".

1. In the Cloudflare dashboard, go to **Workers & Pages**, then **Create application**, then **Get started**, then **Drag and drop your files**.
2. Name the project and select **Deploy site**.
3. Drop in a zip or folder with `index.html` at the top, then select **Save and Deploy**.
4. Open the address Cloudflare gives you. You should see a dark gray page that says "A private place to plan stepping away." and a **Start the guide** button.

To update later, open the project, choose **Create a new deployment** and drop the new files in.

**Option B: paste a Worker.** If you already made a Worker:

1. Open it, choose **Edit code**, and delete everything.
2. Paste in all of `dist/worker.js` and choose **Deploy**.

It serves the same page with strict security headers. A Worker made by uploading static files has no code to edit, so use Option A for those.

Cloudflare moves its menus around now and then. Their docs have the current names.

**If you only see a header and a short "needs JavaScript" note,** the script didn't start. Reload, turn off any content blocker for the site,
and check that you uploaded the single `index.html` from `dist/`, not pieces of the source folder.

## Saving progress

Nothing is saved unless the person chooses to save it. There are two ways in:

| | What happens |
|---|---|
| **Start the guide** (default) | Everything stays in the tab and disappears when it closes. Nothing is written anywhere. |
| **Save my progress on this device** | They pick a passphrase. Their answers, checklists, reasons, contact log and notes are locked and kept in the browser. Next visit, they enter the passphrase to unlock. |

**How the lock works** (`js/vault.js`): the passphrase is stretched with PBKDF2-SHA256 (600,000 rounds, random salt) into a 256-bit key,
and the data is sealed with AES-256-GCM (a fresh random value each save). Only the sealed result is stored. The key lives in memory while
the page is unlocked, and locking, going idle or Quick exit all drop it. No server ever sees the passphrase or the data, because there's no server.

- **Backup file.** Settings has "Download an encrypted backup". It's locked the same way, so it's fine in a cloud drive. It's how you move to another device or get your progress back if the browser's data is cleared. "Open a backup file" on the first page restores it.
- **No reset.** If the passphrase is forgotten, the data is gone. The create form says so and asks them to confirm.
- **Why not save by IP address?** An IP address is shared by everyone on the same Wi-Fi, home, school or phone network, and it changes a lot. People would see each other's notes or lose their own. For someone hiding this from a household member that's dangerous, and it would mean logging visitors' addresses. Saving locked, on their own device, avoids all of that.
- **Private windows.** Some browsers refuse to store anything in a private window, or wipe it when it closes. The site notices and says so. The backup file still works.
- **Syncing between devices** needs a server. Cloudflare has a free database tier, so a free version is possible later, but it's more work and more to secure. For now, a backup file is the free way.

## Quick exit

The red **Quick exit** button in the header wipes the page and goes to a site you pick in Settings (it has to start with `https://`).
Pressing **Esc three times** quickly does the same thing.

Browsers also treat Esc as "stop loading", which can cancel the move and leave a blank page. The code guards against that: it stops the extra Esc presses
and retries the move if one gets through late. It was tested in Chromium with automation, but never by hand in a real Firefox or Safari, so please try it in yours.

## Support and sponsors

Two small columns sit beside the page on wide screens: 1280 px wide and 560 px tall or more. Phones and narrow windows never show them.
They appear on every tab except the first page and the questions, they stay in view while you scroll, and they hide when the screen hides itself for privacy.
(The header and tabs stay at the top while you scroll too.)

- **Left, "Keep this free":** a link to the Ko-fi page.
- **Right, "Help and ideas":** the one email address for help, bug reports, suggestions and sponsor enquiries. It has an **Email us** button (a `mailto:` link), a **Copy the address** link, and a note that the message stays in the sender's sent mail.
  Under it is the **Sponsor spot**, a solid-bordered rounded card that says the space is open and points to the same address, so the email only shows up once.

All of it is set up in one file, `js/support.js`: the Ko-fi address, the email address and the sponsor.
To change a link, edit that file, run `node tools/build.js`, then upload the new `dist/index.html` (or paste the new `dist/worker.js`).
When you get a sponsor, replace `sponsor: null` with their name, one line of text and an `https://` address, then rebuild. The open spot turns into a card labeled **Sponsor**, and the help email stays above it.
Links must start with `https://`. Anything else, `javascript:` included, is ignored and the open spot shows instead.

To show the columns on fewer tabs, edit `NO_RAILS` near the top of `js/app.js`.

The rules, also in [SECURITY.md](SECURITY.md): text links only, hand-picked, always labeled. Never an ad network, analytics or tracking pixel. Never anything that watches or contacts
a person who chose distance (spy apps, people-search) or profits from a hard moment (dating, get-them-back services, loans, gambling). The page's security policy would block such
scripts anyway. Clicking the Ko-fi or sponsor link leaves the site and shows in the browser history, and each says so. The email button opens the person's own email app, and the message stays in their sent mail, which the card also says.

## Building

You only need Node 18 or newer. There's nothing to install.

```bash
node tools/build.js
```

It reads `index.html`, `css/`, `js/` and `content/`, and writes `dist/index.html` (the whole site in one file) and `dist/worker.js`.
The build stops if the result would load anything from another file or website. It also writes the page's Content-Security-Policy with the exact
fingerprints of the inline style and script, so the browser runs those and nothing else, and every network request is blocked.
Commit `dist/` after building. GitHub checks that it matches the source.

## Project layout

```
index.html              The page shell used while developing
css/app.css             All the styling (dark gray theme)
js/app.js               Start-up, navigation, Quick exit and Esc x3, idle lock, "Skip to content"
js/vault.js             Locking and saving on the device (WebCrypto)
js/store.js             The person's data in memory, and when it gets saved
js/dom.js, content.js   Small helpers, and loading the guide text
js/support.js           The Ko-fi link, sponsor email and sponsor (the one place to change them)
js/views/               gate (first page), intake, home (the guide), tools (Pause, Decode, journal), safety (and resources), settings, rails (the side columns)
content/                The guide: core.json is shared by every path, plus ex / parent / friend / other
tools/build.js          Builds dist/ (the one-file site and the Worker script)
tests/                  Browser tests (see below)
dist/                   Built output. Upload dist/index.html
```

While developing, any static server will do, since the multi-file page fetches `content/*.json`:
`python3 -m http.server 8080`, then open `http://localhost:8080/`.

## Editing the guide

The guide is data, so you can change or add advice without touching JavaScript. Run `node tools/build.js` afterwards.

**Files.** `core.json` has what every path shares: steps, the safety page, the Pause toolkit, the Decode types, resources and the source list.
`ex.json`, `parent.json`, `friend.json` and `other.json` each have that path's intro, questions, "what to expect" and its own steps.

**A step** (the `//` notes are just for explaining; real JSON can't have comments):

```json
{
  "id": "ex-home",                  // unique across all files
  "phase": "prepare",               // prepare | break | hold | rebuild
  "title": "Sort out where you’ll live",
  "summary": "One or two sentences shown when the step is collapsed.",
  "how": ["Concrete action one.", "Concrete action two."],
  "scripts": [{ "label": "Short, calm", "text": "Words someone can copy." }],   // optional, each gets a Copy button
  "tool": "reasons",                // optional button: reasons | urge | contact | journal | safety | digital | privacy
  "requires": ["home"],             // only show if one of these flags is set
  "unless": ["safety"],             // hide if any of these flags is set
  "variants": [{ "when": "safety", "summary": "…", "how": ["Different advice for people who may not be safe."] }],
  "src": ["cc-hoover"]              // ids from core.json "sources"
}
```

**Tab names vs. ids.** The tool ids `urge` and `contact` are internal and didn't change when the tabs were renamed. `urge` opens **Pause** and `contact` opens **Decode**.

**Flags** come from the questions. Each path's follow-up options live in its JSON file (`questions[].options[].id`). Those option ids,
plus `safety` (answered Yes or Not sure) and `stage_deciding` / `stage_preparing` / `stage_started`, are what `requires` and `unless` check.
A step with neither field shows for everyone on that path.

**Adding a source:** add `{ "id", "title", "by", "url" }` to `sources` in `core.json`, then put its id in a step's `src`.

A JSON mistake stops the guide from loading, and the page says so. GitHub's build also checks every JSON file.

## Changing the name

Change `app.name` and `app.tagline` in `content/core.json`, and the `<title>` and brand text in `index.html`.
The browser tab title is plain on purpose, so it doesn't give away the topic.

## Testing

`tests/e2e.js` drives a real browser (Playwright) through the whole site: the guest flow, saving, locking and unlocking, wrong passphrases,
a tampered copy, backup download and restore on a "fresh device", idle lock, blocked storage, Quick exit and Esc x3, the security policy,
the phone layout, the side columns (where they show, their links, keyboard order, staying in view), the sticky header and tabs, the gray look and one button style on every tab, the logo and tab icon, and strike-through on the checkable lists.
It runs against the one-file page, the Worker script and the multi-file folder. 269 checks pass.

```bash
npm install playwright && npx playwright install chromium
node tools/build.js && node tests/e2e.js
```

**Only Chromium was tested.** Firefox and Safari weren't available where this was built. The page sticks to long-standing standards, but if it
misbehaves in another browser, please report it (private reports: [SECURITY.md](SECURITY.md)).

## Content and sources

The guide is general information, not therapy, medical or legal advice, and it says so on screen. The advice draws on 18 sources: domestic violence
advocacy groups, therapist-written guides and psychology reporting. Each step lists its sources, and the full list is in the app under **Resources**.

If someone is in danger, call your local emergency number. In the US, the National Domestic Violence Hotline is 1-800-799-7233 (text START to 88788),
and 988 reaches the Suicide & Crisis Lifeline. **Those are US numbers and nobody has independently verified them, so check them before you launch.**

## Publishing the code

It's safe to make the repository public. It has no keys, accounts or personal data, and the security doesn't depend on the code being secret.

1. Make a GitHub account. A public repository shows its owner's username, so use a separate account if you want to stay anonymous.
2. Create a repository set to **Public**.
3. Upload everything with GitHub Desktop, or `git add . && git commit && git push`.
4. Go through the checklist in [SECURITY.md](SECURITY.md).

**Pick a licence.** With none, people can read the code but have no right to reuse it. MIT is a common choice. It's your call, so none is included.
