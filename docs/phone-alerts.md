# Phone alerts

LeafyGrove can make your phone buzz, also when LeafyGrove is closed. It buzzes for exactly three kinds of thing, and you choose which
of them each phone gets:

| On the page | When | How urgent |
|---|---|---|
| **Something stopped working** | a program on the server stops doing its job and there is nothing Argus may do about it (`broke` events, `docs/checks.md`) | high: it may wake the phone; it waits up to 6 hours if the phone is off |
| **Something needs my yes** | a restart waits for your yes (`needs-yes`); you answer it on Argus's card | high, 6 hours |
| **Daily summary** | once a day, at 08:00 unless you set another time | normal; it waits up to 12 hours |

It never buzzes when Argus fixed something by itself, or when something came back on its own (`fixed`, `recovered`): that
stays on the page and goes into the next daily summary.

It never buzzes, and is never in the daily summary, for **a quiet section** (Mentor: the owner wants no Mentor notifications,
ever) or **a task the owner marked "Known, low priority"** until it works again or fails another way (4.45.0;
`server/quiet.py`, docs/home.md "Quiet"). The event is still written to the events file.

So that the phone never becomes noise:
- the same thing (same check, same kind) does not buzz again within **30 minutes**. If it keeps going wrong, the quiet
  time grows to 1 hour, 2 hours, then 4 hours, and it is back to 30 minutes once that thing has been quiet for 12 hours;
  nothing is lost: every event stays in the events file and in the daily summary;
- at most **6 buzzes per person in any hour**. What comes after that is not lost: it is folded into **one** later message,
  *"3 more things happened. Open LeafyGrove."*, sent as soon as the hour has room again;
- a newer message about the same thing replaces one the phone has not shown yet, and on the phone a newer notification
  about the same thing replaces the older one instead of stacking;
- **one unplugged drive buzzes once**: the drive's own message names the programs that went with it (*The media drive is not
  connected; Jellyfin and Audiobookshelf cannot read it*), the same folding Watch does (docs/checks.md, drive check);
- **what you just did yourself does not buzz**: when your own restart from Watch or Today did not help, or could not be sent,
  the page you pressed it on says so, so the phone keeps still for **2 minutes after your press**. It still goes into the
  events, onto the page and into the daily summary; an outcome that comes later than that buzzes as usual.

Only **owners** get alerts (`docs/people.md`); a learner never sees the page. A phone turned on before there was a
people file keeps getting its alerts after one is written: it counts for the owners (with several owners, for all of
them), every owner sees it in his list and can remove it, and it becomes his own when that phone turns alerts on again.
A learner never sees or gets it.

Only two names sign a buzz (4.48.0): **Argus** means *something broke, go look*, and **Zeus** means *this needs your yes*.
On the lock screen a message that waits for you starts with **Zeus needs your yes:** and the name of the thing (*Zeus needs
your yes: Media player*); its first line then says what is wrong. A message that something stopped working starts with
**Argus:** and keeps Argus's own words (*Argus: Media player is not running*). The daily summary, the *N more things*
message and a test buzz are signed by no one. One problem is one buzz: the drive folding and the quiet times below hold
for both signers. On a computer the same alerts show as notifications, and the page says *show an alert* instead of *buzz*.

## Turning it on (the owner, on the phone)

These are the steps as you will read them; nothing here needs a terminal.

1. On the phone, open LeafyGrove **at its usual secure address** (the one that starts with `https`, through your home network's
   sign-in). In Chrome: tap the three dots **⋮**, then **Add to home screen** (it may say **Install app**). Open LeafyGrove from
   the new icon.
2. Tap **More**, then **Phone alerts**. (On Today there is also one quiet line, *Your phone can buzz when something needs
   you*, with **Set up phone alerts**; **Not now** hides it for good on that phone.)
3. Tap **Turn on alerts on this phone**. The phone asks whether LeafyGrove may send notifications: tap **Allow**.
4. Tap **Send a test buzz**. It should arrive within a few seconds, also when LeafyGrove is closed. Below the button the page
   says when the last message was handed to the phone's message service, or what went wrong.
5. Choose with the three switches what this phone gets. Each switch changes at once.

On the same page: **Turn off on this phone**, and **Your other devices** with **Remove** for each. At most 8 devices per
person. Each device in the list says when it was set up and when LeafyGrove last handed it a message, in words that claim no
more than the server knows: *Set up November 11. Last message delivered to its message service: yesterday, 8:00 AM.*, or
*… No message delivered to its message service yet.* When the last try failed, the row has one more line right under
the name, in the warning colour: *Last try failed:* and what went wrong (*The browser's message service did not answer
in time. LeafyGrove tried twice.*); the line below it still gives the last success. It never says a message reached the
phone: the message service (the browser's: Google's for Chrome, Mozilla's for Firefox) can keep accepting messages for
an address no phone listens to any more. A reason saved before 4.43.0 keeps its old words (*The phone maker's …*) until
that device's next failed try.

Dates read one way on the whole page, this device's card included: *today*, *yesterday* or the date, with the time where
one is shown (*On since today, 9:00 AM.*). Two devices with one name set up on the same day (this device counts) would
read the same, so their rows give the set-up time too (*Set up November 11, 8:00 AM.*); every other row gives the date
alone. The newest set-up comes first, so the order is the same on every device.

A device with **this** device's name whose last delivery is more than a minute older than this device's gets one more
line next to its **Remove**: *If this is an old copy of this phone, Remove it.* (*computer* on a computer). It is only a
hint, and the page words it as one: the name is only the kind of device and the browser (*Android phone, Chrome*,
*Windows computer, Chrome*), so two real devices of the same kind share it. Both need a delivery: a device that has taken
no message yet is never called a copy, and two live devices that took the same message are seconds apart. A test buzz
goes to one device only, so right after one, a same-named device whose last message was the morning summary can get the
hint until the next summary; its set-up date helps tell which is which.

On a computer the page is not in the strip of sections at the top (it would crowd it); open LeafyGrove's address with
`phone` at the end (`<base>/phone`).

If the page says *Notifications are blocked for this page*, the phone said no earlier; the page lists the three taps that
allow them again. If it says *This browser cannot do it yet*, add LeafyGrove to the home screen first (the page shows how).
If it says *Alerts can be turned on and tested only when LeafyGrove is opened through its secure address*, the page was
opened another way (for example by the server's plain address): open it through the secure one.

## When the phone gets a new address

The phone's browser can give LeafyGrove a new address for its messages: after notifications were switched off and on, site data
was cleared, or the browser decided so itself. Before 4.43 the server then kept the old record, which went on taking
messages for an address that leads nowhere, and Turn on made a second one. Since 4.43.0:

- **The page keeps this browser's id.** The id is the same checksum of the address the server uses. The page keeps it,
  together with the server's public key, in the browser's own storage: IndexedDB database `elaia`, store `push`, key
  `device`, the one place both the page and the service worker can reach. Turn on writes it, opening the page while
  alerts are on refreshes it, Turn off clears it. The address itself is not kept there.
- **Turn on names the record it replaces.** When the kept id is not the current address's, the page sends it as
  `replaces`. The server retires that record only when it is the same person's (or from before the people file, as
  above). An unknown id or another person's is ignored, and the answer is the same either way, so it tells nobody whether
  such an id exists. The new record keeps the old one's switches (what it buzzes for).
- **The service worker does the same while LeafyGrove is closed.** It listens for `pushsubscriptionchange`. It signs up again
  with the same server key (the one it kept, or the server's) and tells the server, naming the old record. That name
  comes from the event's old address, or from the kept id when the event brings none. The record keeps its name and
  switches. If the server cannot be reached, the kept id stays, so the next Turn on still names it.
- **A removed device stays removed.** The worker asks with `only_if_known`: the server takes the new address only when
  it finds the record it replaces (or the same address) for the same person. If that record is gone (**Remove** was
  tapped on another device, or the server dropped an address its message service called dead), nothing is added and the
  kept id stays as it was. **Turn on** on that device signs it up again, when you want it. The answer for an id that
  is unknown and for another person's is the same.
- **Without storage** (a private window, storage blocked) everything works as before 4.43, only nothing is replaced. An
  old record then shows under **Your other devices** with the hint above.

If a phone stops getting alerts: open **Phone alerts** on it. If it says alerts are off, tap **Turn on alerts on this
phone**: the new record replaces the old one. If an old copy is still listed, **Remove** it.

Not every browser fires `pushsubscriptionchange`; Chrome on Android may never fire it. On such a phone the page's next
Turn on does the work. The tests prove the worker's code in Chromium and in a stand-in; only a real phone can show whether
the event comes, that the message service delivers to the new address, and that the installed app and its worker share the
kept id.

## What leaves the server, and to whom

Only one thing, and only when something buzzes: **an encrypted message to the browser's push service** (for Chrome,
Google's; for Firefox, Mozilla's; the address is the one the phone's browser gave when you tapped Allow). The message is locked for that
one phone (RFC 8291): the push service carries it but **cannot read it**. It holds the event's title, a short body (at most
2,000 bytes in all), the place on the page it opens, its time and kind. The request is signed with the server's own key
(RFC 8292), so the push service knows it comes from the same server each time; the signature carries a contact address,
`mailto:elaia@example.invalid` unless you set another (a made-up address under the reserved name `.invalid`). <!-- private-ok -->

The server only ever calls a known push service: the address must be `https` with no port written out (so port 443),
and its host must be
`fcm.googleapis.com` or end in `.push.services.mozilla.com`, `.notify.windows.com` or `.push.apple.com`. Anything else is
refused when a phone is added and again before every message; a redirect is never followed. Nothing else about you, your
programs or your network is sent anywhere. In the clear, outside the encrypted part, the push service sees how long it may
hold the message, how urgent it is, and a topic made from the subject with a secret from the server's key (so it cannot
guess what the message is about; a newer message with the same topic replaces one the phone has not fetched yet).

Sending runs on its own thread with a small queue, so neither Argus's checks nor the page ever wait on the network (10
seconds per try). When the push service says the phone is gone (404 or 410), that device is removed. When it is busy or
does not answer (429, 5xx, no answer), LeafyGrove tries once more a minute later and then shows the reason in plain words next
to the device.

## The daily summary

`server/summary.py`, its own small thread. Once a day at `ARGUS_SUMMARY_AT` (local time, default `08:00`) it makes ONE
`summary` event (it goes to the events file like every event, and buzzes the phones that want it). Its title is for a
tired person, its body a few short sentences. What needs you comes first, from the same list as Today's
([home.md](home.md), "One list of needs"), so the message and the page say the same number; then the events of the last 24 hours:

| A day like this | Title | Body |
|---|---|---|
| nothing happened | Yesterday: everything worked | Argus checked 3 things all day, and nothing stopped working. Nothing waits for you. |
| a repair you allowed | Yesterday: 1 thing stopped working, Argus fixed it | Argus restarted Media player as you allowed, and it works now. Nothing waits for you. |
| a restart you did from the page | Yesterday: 1 thing stopped working, you fixed it | You restarted Media player from the page, and it works now. Nothing waits for you. |
| nothing happened, but a part did not answer | Argus could not check everything | Argus checked 2 things all day, and nothing stopped working. 1 part did not answer, so something may wait for you. |
| something needs you | 2 things need you | Media player runs, but cannot read its drive. No word from your PC's backup for 16 days. |

It names the first three (each cut at a word after 120 letters, so the end of the message always fits), and *And 4 more on
Today.* It asks every section that is not quiet, all at once, for at most 12 seconds. Argus is a part too: while he
does not know whether a checked thing works, he counts as one that did not answer: not looked at yet, or he could not look (a
container that lets nobody in, a check that could not run). A check that rests on purpose is not one of those. Only things with an
answer count in *Argus checked 2 things*, and Today's heading counts the parts the same way.
*Nothing waits for you* is there only when the list is empty **and** every part answered; otherwise *1 part did not answer, so
something may wait for you.* The backups have no line of their own any more (4.43.0 to 4.79.0): they are on the list like the rest.

The date of the last summary is saved before the message is made, so a restart never sends a second one. If the server
was off at the set time, the summary goes out when it is back only within 4 hours after that time; later, that day has
none. `ARGUS_SUMMARY=0` turns it off.

## Files and settings

| What | Where (setting) | |
|---|---|---|
| The server's key pair | `~/.config/argus-ui/push-key.pem` (`ARGUS_PUSH_KEY`) | made on first need; mode 600; never logged, never in an answer |
| The devices | `~/.local/state/argus-ui/push-devices.json` (`ARGUS_PUSH_DEVICES`) | mode 600; `{id, person, label, endpoint, keys, kinds, made, last_ok, last_error}` |
| The last summary's date | `~/.local/state/argus-ui/summary.json` (`ARGUS_SUMMARY_STATE`) | |
| This browser's id and the server's public key | on the phone: IndexedDB `elaia`, store `push`, key `device` | `{id, key}`; never the address |
| The contact in the signature | `ARGUS_PUSH_CONTACT` | `mailto:` or `https:`; default `mailto:elaia@example.invalid` <!-- private-ok --> |
| Summary time / off | `ARGUS_SUMMARY_AT` (`08:00`), `ARGUS_SUMMARY=0` | |

Both secret files are written through a temporary file in the same folder and renamed, readable by the server's user only.
A device's address (`endpoint`) works like a secret: it is never written to a log and never sent back to the page. The page
tells which device is itself by a checksum of its own address (`id`).

Phone alerts need the Python package `cryptography` on the server (many Linux systems have it already; otherwise install
the system's `python3-cryptography` package). Check with `python3 -c "import cryptography"`. Without it, the Phone alerts page says *Phone alerts are not available on this server*
with the reason, and everything else works as before.

Routes (all the owner's, `docs/people.md`): `GET api/push/status` (available or why not; your devices without their
addresses; the public key the browser needs), `POST api/push/subscribe` (optional `replaces`: the id of the same person's
record this address takes over; optional `only_if_known: true`, sent by the service worker: add nothing unless that record
or this address is already the person's, answer 404 otherwise), `api/push/kinds`, `api/push/forget`,
`api/push/test` (one test message to one device, at most one per 10 seconds). Turning on and testing also need a trusted
request: one that came through the secure front door with a sign-in, and not from the server itself.

## Turning it off

- One phone: **Turn off on this phone** on the page, or **Remove** it from another device.
- Everything: remove every device on the page. With no devices nothing is ever sent.
- The daily summary only: `ARGUS_SUMMARY=0` in the service's settings, then restart LeafyGrove.

## Starting over (throw the key away)

If you think the key or the devices file got out, or a phone stopped getting alerts and turning them off and on did not
help:

1. On the server, move both files aside to dated names (never delete them right away):
   `mv ~/.config/argus-ui/push-key.pem ~/.config/argus-ui/push-key.pem.set-aside-$(date +%Y%m%d-%H%M)` and the same for
   `~/.local/state/argus-ui/push-devices.json`.
2. Restart LeafyGrove. A new key is made the next time the page asks.
3. On each phone: open **Phone alerts**, tap **Turn off on this phone** if it still says on, then **Turn on alerts on this
   phone** again. Phones signed up with the old key get nothing more.

## For developers

`server/push.py` (encryption RFC 8291 `aes128gcm`, VAPID RFC 8292 ES256, the host rule, the devices file, the sender
thread, the sink registered with `notify.register()`, the routes' logic), `server/summary.py`, `web/sw.js` (`push`: always
shows a notification, `tag` = what it is about, the existing `static/argus-192.png` as its icon, no badge;
`notificationclick`: focuses an open LeafyGrove window and sends it to the place, or opens one; `pushsubscriptionchange`: signs
up again and names the record it replaces; `activate`: keeps the current id when none is kept), `web/js/alerts.js` and
`web/css/alerts.css` (the page and Today's line).

Tests: `tests/push_test.py` (RFC 8291 Appendix A to the byte, a round trip decrypted as a browser does, the VAPID token
verified, the host rule, a fake push service on `127.0.0.1`: 201, 410, 500 then 201, 429 twice, a timeout, a redirect not
followed; the sink's rules; the summary's words, once a day across a restart, the 4-hour rule; the routes for owner,
learner and untrusted requests, no address or key in any answer, mode 600 on Linux; `replaces`: the same person's new
address keeps one record, another person's or an unknown id keeps both with the same answer, a learner cannot retire the
owner's, no `replaces` works as before; `only_if_known`: the worker keeps the name and switches, and adds nothing after
Remove, after the server dropped a dead address, or for an unknown or another person's id (one answer for all three);
what needs him first in the summary; `tests/needs_test.py` has the list itself, a silent section and a quiet one).
`tests/phone-alerts.test.js` (the
page's states, one call per switch, 44 px, 360 px, computed contrast, a learner has no way in, the test buzz decrypted as
a phone would; the service worker in Chromium: a push message delivered with Chromium's own hook shows a notification and
a tap opens the right place; a new address: Turn on sends `replaces` and leaves one record, Turn off clears the kept id,
IndexedDB blocked or never answering changes nothing; `pushsubscriptionchange` dispatched in the real worker replaces the
record and does not sign a removed device back up, and every case of it in a stand-in browser; **Your other devices** at
412 x 915, 360 x 800 and 1920 x 1080, with the names the page really makes: the set-up date and the last success, an
error row with both, the hedged old-copy hint, no hint right after Turn on or for two live devices with one name (seen
from both), each Remove's word inside its button, Remove next to the hint). `ARGUS_PUSH_TEST_ORIGIN` lets the tests use their fake push service; it is honoured only
together with `ARGUS_DEV=1` and only for an `http` address on the same machine. `bash tests/run.sh phone-alerts`.
