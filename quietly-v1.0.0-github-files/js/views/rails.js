// Two small columns that sit beside the page on wide screens (and nowhere else). They stay in view while the page scrolls.
//   left   "Keep this free": a link to the tip jar
//   right  "Help and ideas": the email address for help or suggestions, with the sponsor spot under it (same address, so it only appears once)
//
// They are plain links. There is no script, image or request behind them, and the security policy would block one if there were.
// app.js shows them on every tab, but not on the first page or the questions, and hides them whenever the screen is hidden for privacy.

import { h, icon, copyText } from '../dom.js';
import { C } from '../content.js';
import { SUPPORT, httpsLink, mailLink } from '../support.js';

const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' };
const appName = () => (C.core && C.core.app ? C.core.app.name : 'this guide');

function supportCard() {
  const href = httpsLink(SUPPORT.kofiUrl);
  if (!href) return null;
  return h('aside', { class: 'rail rail-left', 'aria-label': 'Support this guide' },
    h('div', { class: 'rail-card' },
      h('h2', { class: 'rail-title', text: 'Keep this free' }),
      h('p', { text: 'This guide has no paywall and no tracking. If it helped and you’d like to chip in, you can leave a tip on Ko-fi. There’s never any pressure.' })),
    h('a', { class: 'btn rail-btn', href, ...NEW_TAB },
      'Support on Ko-fi', icon('external', 14), h('span', { class: 'sr-only', text: ' (opens in a new tab)' })),
    h('p', { class: 'rail-note', text: 'Opens Ko-fi in a new tab, and will show in your browser history.' }));
}

/** Help and suggestions. Left out if the address isn't a proper one. */
function helpNodes() {
  const mail = mailLink(SUPPORT.email, appName() + ': help, ideas or sponsoring');
  if (!mail) return [];
  return [
    h('div', { class: 'rail-card' },
      h('h2', { class: 'rail-title', text: 'Help and ideas' }),
      h('p', { text: 'Stuck, found a problem, or have an idea for this page? Email us.' }),
      h('p', { class: 'rail-email', text: SUPPORT.email })),
    h('a', { class: 'btn rail-btn', href: mail }, 'Email us'),
    h('button', { type: 'button', class: 'link rail-copy', 'aria-label': 'Copy the email address', onclick: () => copyText(SUPPORT.email) }, 'Copy the address'),
    h('p', { class: 'rail-note', text: 'Opens your email app. The message stays in your sent mail, so use an account only you can see.' }),
  ];
}

/** The sponsor spot: filled in when there is a sponsor, otherwise open (the open spot points at the help address above it). */
function sponsorNodes(hasMail) {
  const s = SUPPORT.sponsor;
  const sponsorHref = s && httpsLink(s.url);
  if (s && s.name && sponsorHref) {
    return [
      h('div', { class: 'rail-slot filled' },
        h('p', { class: 'rail-label', text: 'Sponsor' }),
        h('h2', { class: 'rail-title', text: s.name }),
        s.line ? h('p', { text: s.line }) : null),
      h('a', { class: 'btn rail-btn', href: sponsorHref, ...NEW_TAB, rel: 'noopener noreferrer sponsored' },
        'Visit ' + s.name, icon('external', 14), h('span', { class: 'sr-only', text: ' (opens in a new tab)' })),
      h('p', { class: 'rail-note', text: 'Chosen by hand. Opens in a new tab, and will show in your browser history.' }),
    ];
  }
  if (!hasMail) return [];
  return [
    h('div', { class: 'rail-slot' },
      h('p', { class: 'rail-label', text: 'Sponsor spot' }),
      h('h2', { class: 'rail-title', text: 'This space is open' }),
      h('p', { text: 'Would you like to sponsor it? Email the same address. We’d be glad to hear from you.' })),
    h('p', { class: 'rail-note', text: 'Sponsors are picked by hand and clearly labeled. They never get any information about visitors.' }),
  ];
}

function helpAndSponsorColumn() {
  const help = helpNodes();
  const parts = [...help, ...sponsorNodes(help.length > 0)];
  if (!parts.length) return null;
  return h('aside', { class: 'rail rail-right', 'aria-label': 'Help and sponsor' }, ...parts);
}

/** Creates the columns the first time they are needed. Returns { show(on) }. */
export function mountRails() {
  let nodes = null;

  function build() {
    nodes = [supportCard(), helpAndSponsorColumn()].filter(Boolean);
    nodes.forEach((n) => { n.hidden = true; });
    document.getElementById('view').after(...nodes);      // after the page content, so keyboard users reach it last
  }

  return {
    show(on) {
      if (on && !nodes) build();
      if (nodes) nodes.forEach((n) => { n.hidden = !on; });
    },
  };
}
