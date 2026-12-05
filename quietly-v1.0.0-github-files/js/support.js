// Where the two small side cards on wide screens point. This is the ONLY place to change them.
//
//   kofiUrl   the tip jar link (left card: "Keep this free")
//   email     where sponsors get in touch (right card)
//   sponsor   null while the spot is open. When there is a sponsor, fill it in:
//               sponsor: { name: 'Example Counselling', line: 'Free first session for anyone leaving a hard relationship.', url: 'https://example.org' }
//
// Rules for what may go in the sponsor spot (they come from who this site is for):
//   - A plain text link only. No scripts, no tracking pixels, no images loaded from another site (the page's security policy would block them anyway).
//   - Nothing that watches, tracks or reaches a person who has chosen distance: no spy or monitoring apps, no people-search, no "find out who is..." services.
//   - Nothing that profits from a hard moment: no dating apps, no get-them-back services, no loans or gambling.
//   - It is always shown with the label "Sponsor", and chosen by hand.

export const SUPPORT = {
  kofiUrl: 'https://ko-fi.com/tuxvo',
  email: 'quietly.info@gmail.com',
  sponsor: null,
};

/** The address if it is a proper https:// link, otherwise null. A mistyped or tampered value shows nothing instead of a bad link. */
export function httpsLink(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && url.hostname.includes('.') ? url.href : null;
  } catch {
    return null;
  }
}

/** A mailto: link for a plain address, otherwise null. */
export function mailLink(address, subject) {
  const ok = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(String(address));
  return ok ? 'mailto:' + address + '?subject=' + encodeURIComponent(subject) : null;
}
