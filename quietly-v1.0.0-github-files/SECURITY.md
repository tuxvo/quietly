# Security

People type private things into this site, so it's built to need as little trust as possible. There's no server, no account and no database.
The host hands out one file and everything else happens in the visitor's own browser. This page covers what that protects, what it doesn't,
and what to switch on if you run your own copy.

## Reporting a problem

Please don't post security problems as public issues. Use the repository's **Security** tab, then **Report a vulnerability**, so it stays private until it's fixed.
(The owner turns this on under Settings, **Security and quality**, **Advanced Security**, **Private vulnerability reporting**.)
Say what you did and what happened, and leave out anyone's real personal information.

## What's protected, and how

| Risk | What stops it |
|---|---|
| Remote attack on a server or database | There isn't one. The host only serves a single file. |
| Someone reads the saved copy in the browser's storage | It's sealed with AES-256-GCM under a key made from the person's passphrase (PBKDF2-SHA256, 600,000 rounds, random salt, a fresh random value every save). Only the sealed result is stored. |
| Someone reads a backup file | It's the same sealed result, so it can sit in a cloud drive or an email. |
| Guessing the passphrase | Every guess costs 600,000 rounds of PBKDF2, so a long passphrase (several random words) is out of practical reach. The create form asks for 10 or more characters and explains why. |
| A tampered or damaged saved copy or backup | AES-GCM notices any change and refuses the copy. A backup that asks for an absurd amount of work (a made-up iteration count) is refused before any work starts. |
| Malicious script on the page (XSS) | The page never builds HTML from text (no `innerHTML`). The one-file build carries a Content-Security-Policy that allows only its own inline script and style, by fingerprint, and sets `connect-src 'none'`. Injected code couldn't run, and couldn't send anything out. |
| The page loading anything from another site | Nothing loads from outside, and the build fails if it would. No fonts, analytics or trackers. |
| The Ko-fi, help email and sponsor columns on wide screens | They're plain links. There's no ad script, image or request behind them, and the same policy that blocks everything else would block one. Web links open in a new tab with `noopener noreferrer` and must be `https:` (checked in the page, so a mistyped value shows nothing). The email address is checked too, so a value with a hidden second line is refused. They appear on every tab except the first page and the questions, and they hide when the screen locks. |
| Quick exit being turned against the person | It only goes to an `https:` address, checked again when it's used, so a tampered setting can't make it open `javascript:` or `http:` addresses. |
| Being embedded in another page | The Worker version sends `X-Frame-Options: DENY` and `frame-ancestors 'none'`. (A plain file host can't send headers. See below.) |
| Browsers keeping or leaking pages | The Worker sends `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, and the page asks for no referrer too. |

## What this does NOT protect against

- **Someone who can use the unlocked browser, or who controls the device.** Spyware, a keylogger, a shared profile or someone watching the screen can see everything. The lock only helps while the page is locked or closed.
- **Browser extensions.** They can read every page you open, including your notes while unlocked. Use a private window or a clean profile for anything sensitive.
- **Clicking the Ko-fi or sponsor link.** That leaves this site. Ko-fi (or the sponsor) can see a visit, though it isn't told where it came from, and the address stays in the browser history. The Ko-fi and sponsor cards say so next to the button.
- **Emailing us.** The "Email us" button opens the person's own email app. The message goes from their account, stays in their sent mail, and shows us their address. The card says so and suggests an account only they can see. Anyone who reads that inbox could see it.
- **The visit being visible.** Browser history, whoever runs the network, and the host (Cloudflare, GitHub) can see that the site was visited. If someone saves on the device, anyone using that browser can tell site data exists, though they can't read it. "Erase everything saved here" or clearing the browser's site data removes it.
- **A forgotten passphrase.** There's no reset and no recovery, on purpose. A reset would need a server that could open the data.
- **Losing the browser's data.** Clearing site data, closing a private window or switching browsers loses a saved copy unless the person kept a backup file.
- **A takeover of the hosting or GitHub account.** Whoever controls those can publish a changed page that steals passphrases as they're typed. Turn on two-step sign-in for both, keep the repository public so changes are visible, and keep the built output committed so it can be compared with the source.
- **Passphrase guessing by someone who has copied the stored data.** Offline guessing can't be locked out, which is inherent. The 600,000 rounds slow it down, but a weak passphrase still falls.
- **A plain file host can't send security headers.** The page's own policy covers script, style and network use. Framing protection and `no-store` need the Worker version or the host's settings.
- **Esc three times.** It does the same as Quick exit, but it was only tested in Chromium with automation, never by hand in every real browser. Browsers use Esc to stop loading, and the code works around that, so try it in the browser your visitors use.
- **Hotline numbers.** They're US ones and nobody has independently verified them.
- **No independent audit.** No security review or penetration test has been done. The automated tests are real, but they're no substitute. If many people will rely on this, pay for a review.
- **Only Chromium was tested.** Other browsers weren't available when this was built.

## If you run your own copy: checklist

1. **Turn on two-step sign-in** for your GitHub and Cloudflare accounts. Losing either is a bigger risk than anything in the code.
2. **Switch on GitHub's free protections.** Public repositories get them at no cost. In the repository, open **Settings**, then **Security and quality**, then **Advanced Security**, and enable
   Dependency graph, Dependabot alerts and security updates, **Secret scanning**, **Push protection** and **Private vulnerability reporting**. The names change now and then, so go by what GitHub's settings page shows.
   CodeQL is already set up in `.github/workflows/codeql.yml`, so don't also switch on "Default setup" for code scanning.
3. **Protect the `main` branch** (Settings, Rules): require a pull request, and require the **Build and check** workflow to pass.
4. **Don't turn on analytics.** Cloudflare Web Analytics would add a tracking script. The page's policy would block it, but leaving it off keeps the promise honest all the way through.
5. **Check the hotline numbers** in `content/core.json` for wherever your visitors live.
6. **Keep the sponsor spot honest.** `js/support.js` is the only place the Ko-fi link, the help email and the sponsor live. Take a sponsor only as a hand-picked text link labeled "Sponsor". Never add an ad network, analytics or a tracking pixel. Turn down anything that watches or contacts a person who chose distance (spy apps, people-search) or profits from a hard moment (dating, get-them-back services, loans, gambling). The page's policy (`default-src 'none'`) would block such scripts anyway, so don't loosen it.
7. **Never put secrets in the repository.** This version doesn't need any. If you ever add a key, keep it in the host's settings, not in a file.
