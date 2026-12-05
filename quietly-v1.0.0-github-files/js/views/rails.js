// Two small cards that sit beside the page on wide screens (and nowhere else):
//   left   "Keep this free": a link to the tip jar
//   right  the sponsor spot: open for now, with an email button
//
// They are plain links. There is no script, image or request behind them, and the security policy would block one if there were.
// app.js shows them on every tab, but not on the first page or the questions, and hides them whenever the screen is hidden for privacy.

import { h, icon, copyText } from '../dom.js';
import { C } from '../content.js';
import { SUPPORT, httpsLink, mailLink } from '../support.js';

const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' };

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

function sponsorCard() {
  const s = SUPPORT.sponsor;
  const sponsorHref = s && httpsLink(s.url);
  if (s && s.name && sponsorHref) {
    return h('aside', { class: 'rail rail-right', 'aria-label': 'Sponsor' },
      h('div', { class: 'rail-slot filled' },
        h('p', { class: 'rail-label', text: 'Sponsor' }),
        h('h2', { class: 'rail-title', text: s.name }),
        s.line ? h('p', { text: s.line }) : null),
      h('a', { class: 'btn rail-btn', href: sponsorHref, ...NEW_TAB, rel: 'noopener noreferrer sponsored' },
        'Visit ' + s.name, icon('external', 14), h('span', { class: 'sr-only', text: ' (opens in a new tab)' })),
      h('p', { class: 'rail-note', text: 'Chosen by hand. Opens in a new tab, and will show in your browser history.' }));
  }

  const subject = 'Sponsoring ' + (C.core && C.core.app ? C.core.app.name : 'this guide');
  const mail = mailLink(SUPPORT.email, subject);
  if (!mail) return null;
  return h('aside', { class: 'rail rail-right', 'aria-label': 'Sponsor spot' },
    h('div', { class: 'rail-slot' },
      h('p', { class: 'rail-label', text: 'Sponsor spot' }),
      h('h2', { class: 'rail-title', text: 'This space is open' }),
      h('p', { text: 'Would you like to sponsor it? We’d be glad to hear from you.' })),
    h('p', { class: 'rail-note' },
      'Sponsors are picked by hand and clearly labeled. They never get any information about visitors. To get in touch, email ',
      h('span', { class: 'rail-email', text: SUPPORT.email }), '.'),
    h('a', { class: 'btn rail-btn', href: mail }, 'Email about sponsoring'),
    h('button', { type: 'button', class: 'link rail-copy', 'aria-label': 'Copy the sponsor email address', onclick: () => copyText(SUPPORT.email) }, 'Copy the address'));
}

/** Creates the cards the first time they are needed. Returns { show(on) }. */
export function mountRails() {
  let nodes = null;

  function build() {
    nodes = [supportCard(), sponsorCard()].filter(Boolean);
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
