# Mail: the hello@ inbox on Today (4.75.0)

The **Mail** section (`<base>/mail`) shows the ten newest messages in the owner's Purelymail inbox, and its line on Today says
how many are unread and which address the newest unread one came to: *3 unread · newest to hello@example.com*. LeafyGrove
only reads the inbox: it never sends, deletes, moves or marks anything, and a message stays unread after LeafyGrove has
seen it. It is a bundled server plugin (`plugins/mail/`, docs/leafy-plugin.md) with no agent's name, like Mealie
(docs/mealie.md); replies are written in Purelymail's webmail, which **Open webmail** opens.

## What Today says
One line from `GET api/mail/status` (status v2, docs/home.md). It never asks for you (`needs` is always `false`): mail is
news, not a task.

| The inbox | Today's line |
|---|---|
| unread mail, the newest unread among the ten shown | *3 unread · newest to hello@example.com* |
| unread mail, all of it older than the ten shown | *3 unread* |
| nothing unread | *No new mail* |

The count is the inbox's own (IMAP `STATUS INBOX (UNSEEN)`), so it matches what webmail shows. When the inbox can't be read,
the line says why, and the section says what to do:

| State | Line |
|---|---|
| no password file | *Not set up yet: add a Purelymail app password* (nothing is asked) |
| the file is empty | *Not set up yet: the password file is empty* |
| its first line is not one word of printable ASCII | *The password file does not hold a password* |
| no `mail.json`, or no `"user"` in it | *Not set up yet: put your Purelymail login in mail.json* |
| `mail.json` broken or a value wrong (see below) | *mail.json could not be read* |
| the login is refused | *Purelymail refused the login: make a new app password* |
| the certificate does not check out (the password is not sent) | *Purelymail's certificate did not check out* |
| nothing listens, or the line drops | *Purelymail is not answering* |
| no whole look within 5 seconds (a slow trickle counts) | *Purelymail took too long to answer* |
| not IMAP, over 256 KB in one look, or an answer the plugin can't use | *Purelymail answered something unexpected* |

Today never waits longer than those 5 seconds. A good answer is kept 60 s and a failure 30 s; **Check again** asks again
when the kept answer is older than 5 s, and the page re-reads every 15 s. One look at a time: requests that arrive during
a look wait for it and share its answer, so there is only ever one connection to Purelymail.

## The section
The ten newest messages, newest first. Each is who sent it (the name, and the address beside it), the subject, which of your
addresses it came to and when (a time today, *Yesterday*, a weekday this week, else the date; the server's own clock). An
unread message says **New** in words and its sender is in bold. Under the list, *The 10 newest of 214 in the inbox* when there
are more. **Open webmail** opens Purelymail's webmail (shown even before the login is set up).

"Which address it came to": with `"addresses"` in `mail.json` (your hello@ addresses), the first of them that the message's
`X-Original-To`, `Delivered-To`, `To` or `Cc` names, in that order. Without the list, the first `To` (else `Cc`, else
`X-Original-To` or `Delivered-To`). A message that came through a mailing list or a Bcc names your address only in
`Delivered-To` or `X-Original-To`, so the list makes it exact.

## Setting it up (on the server)
1. In Purelymail, make an app password for LeafyGrove: sign in to the account admin pages
   (`https://purelymail.com/manage/login`), open **Users**, click your login, open **App Passwords**, press **Add new** and copy
   the password (it is shown once). Give it a **Name** (for example *LeafyGrove*), leave only **IMAP** ticked under **Scope**,
   and press **Save** at the bottom. An app password can't sign in to webmail or the admin pages, and deleting it in the
   same table stops LeafyGrove's access without touching anything else.
2. Save it on the server as `~/.config/argus-ui/mail-password.txt` (or point `ARGUS_MAIL_PASSWORD_FILE` at another file): the
   password alone on the first line. Only you should be able to read it: `chmod 600`. Never commit it.
3. `~/.config/argus-ui/mail.json` (or `ARGUS_MAIL`) with your login, the full address you sign in to Purelymail with:
   ```json
   {"user": "you@example.com", "addresses": ["hello@example.com", "hello@example.org"]}
   ```
   Optional keys: `"host"` (default `imap.purelymail.com`), `"port"` (default `993`), `"webmail"` (default
   `https://inbox.purelymail.com`), `"addresses"` (above). `"tls": false` is allowed only for a host on this machine
   (`127.0.0.1`, `::1`, `localhost`), the tests' stand-in: anywhere else it is *mail.json could not be read*, so the password
   never travels in the clear.

No restart is needed for the password or `mail.json`: both are read on every request. A new LeafyGrove version (a new
`plugin.py`) needs the usual restart.

## Read-only on the wire
Each look is: connect over TLS, `LOGIN`, `STATUS INBOX (MESSAGES UNSEEN)`, `EXAMINE INBOX` (IMAP's read-only open), one
`FETCH` of the newest ten with `(FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO CC DELIVERED-TO X-ORIGINAL-TO SUBJECT DATE)])`, and
`LOGOUT`, also after a failure. `BODY.PEEK` does not set `\Seen`; `EXAMINE` makes the server refuse changes in any case.
The plugin never sends `SELECT`, `STORE`, `COPY`, `MOVE`, `EXPUNGE`, `APPEND` or `DELETE`, and reads headers only, never a
message's body or attachments.

## The password stays on the server
- It is read from the file on every request and sent only to the mail server, inside TLS, after the server's certificate and
  name have checked out against the system's trusted roots. It is never taken from the environment (`ARGUS_MAIL_PASSWORD_FILE`
  names a file, not the password).
- Never into an answer, the page, a log line or an error: the plugin prints nothing, keeps no text from a failure, and
  answers a bug with *Purelymail answered something unexpected* instead of a traceback (the server would log one).
- Only the owner can call `api/mail/...` and load its page script (no `roles` in the manifest, docs/people.md): a learner
  gets 403, her Today has no Mail line, and Purelymail is not asked.
- Senders, subjects and addresses are drawn as text, never as markup (`<b>x</b>` shows as those characters), cut to one line
  of 160 characters, with control characters dropped.

## Purelymail's IMAP (checked 2026-12-16)
- [Purelymail's technical settings](https://purelymail.com/docs/setup/technical): IMAP at `imap.purelymail.com`, port 993 with
  SSL/TLS (143 with STARTTLS); the user name is the full email address.
- App passwords: Purelymail's support article on app passwords gives the steps in "Setting it up" above, the **Scope**
  boxes (IMAP, SMTP, POP3, DAV, Sieve) and that an app password can't sign in to webmail or the admin pages.

Not verified against the owner's mailbox (no app password existed when this was written): which of `X-Original-To` and
`Delivered-To` Purelymail adds for each of the owner's addresses. `"addresses"` makes the answer right either way.

## Tests
- `python3 tests/mail_test.py -v` (no browser, any OS; `tests/run.sh mail` runs it as "mail model") against
  `tests/fixtures/fake_imap.py`, a stand-in IMAP server: where the files are, every value of `mail.json`, every line above,
  the ten newest and which address each came to, decoded and cleaned headers, the labels for when, the exact commands sent
  (no `SELECT`, `STORE` or anything else that writes, `BODY.PEEK`, `LOGOUT` after a failure too) and the message still unread
  afterwards, each failure (a refused login, a closed port, a line dropped after login, a slow greeting and a trickling one
  under a 0.5 s limit, an HTTP answer, a 2 MB header, an inbox that won't open), TLS with a certificate the system doesn't
  trust (refused, nothing sent) and one it does (made with `openssl`; CI fails rather than skips without it), the cache (one
  look a minute, failures 30 s, a new password at once, Check again, four requests sharing one look), the password in no
  answer and no output, the bundled plugin on a real server (the password not in its log) and a learner's 403.
- `bash tests/run.sh mail` (browser): Today's line without a password and with one, the section's messages newest first with
  **New** for unread, which address each came to, Check again by keyboard with focus kept, the password on no page, 375 px,
  and a subject and sender like `<b>x</b>` drawn as text. `run.sh` starts the fake on `MAIL_PORT` and points the server at it.
