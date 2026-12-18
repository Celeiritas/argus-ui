#!/usr/bin/env python3
# A stand-in IMAP server for the Mail section's checks (plugins/mail, docs/mail.md); never a real mailbox. It speaks just
# enough IMAP4rev1 for the plugin, plain or over TLS: the greeting, CAPABILITY, LOGIN, STATUS, EXAMINE / SELECT, FETCH,
# STORE (recorded, so a check can prove the plugin never sends it), NOOP and LOGOUT.
# What it answers comes from a scenario file, read at every connection so a check can change it between looks:
#   {"mode": "ok" | "refuse" | "slow" | "drip" | "garbage" | "huge" | "bye" | "noexamine", "user": "<login it accepts>",
#    "password": "<password it accepts>", "delay": 2,
#    "messages": [{"from": "Ada <ada@example.com>", "to": "hello@example.com", "delivered_to": "", "subject": "...",
#                  "minutes_ago": 5, "seen": false}, ...]}          (oldest first, as a mailbox numbers them)
# slow: waits `delay` seconds before the greeting; drip: the greeting one byte every `delay` seconds (never trips a per-step
# timeout); garbage: answers like a web server; huge: a FETCH literal of 2 MB; bye: drops the connection after LOGIN;
# noexamine: EXAMINE is refused. Every command is recorded as {"cmd", "args"} in .seen (LOGIN's password replaced by
# "<password>"), and appended to <scenario>.seen.jsonl when run as a program, so a check can see what reached it. A FETCH of
# BODY[...] without .PEEK marks the message seen, as a real server does, so a check can tell.
#   python3 tests/fixtures/fake_imap.py <port> <scenario.json> [cert.pem key.pem]
import email.utils, json, re, socketserver, ssl, sys, threading, time

def _tokens(s):
    """IMAP arguments: atoms, "quoted strings" (backslash escapes) and (parenthesised lists) kept whole."""
    out, i = [], 0
    while i < len(s):
        c = s[i]
        if c == ' ': i += 1; continue
        if c == '"':
            j, buf = i + 1, ''
            while j < len(s) and s[j] != '"':
                if s[j] == '\\' and j + 1 < len(s): j += 1
                buf += s[j]; j += 1
            out.append(buf); i = j + 1; continue
        if c == '(':
            depth, j = 0, i
            while j < len(s):
                depth += s[j] == '('; depth -= s[j] == ')'; j += 1
                if depth == 0: break
            out.append(s[i:j]); i = j; continue
        j = i
        while j < len(s) and s[j] != ' ': j += 1
        out.append(s[i:j]); i = j
    return out

def _header(m, fields):
    when = email.utils.formatdate(time.time() - 60 * float(m.get('minutes_ago', 0)), localtime=False)
    have = {'FROM': m.get('from', ''), 'TO': m.get('to', ''), 'CC': m.get('cc', ''), 'DELIVERED-TO': m.get('delivered_to', ''),
            'X-ORIGINAL-TO': m.get('original_to', ''), 'SUBJECT': m.get('subject', ''), 'DATE': m.get('date', when)}
    lines = [f'{k.title()}: {have[k]}' for k in fields if have.get(k)]
    return ('\r\n'.join(lines) + '\r\n\r\n').encode('utf-8')

def make_server(port, scenario, tls=None, log=None):
    seen = []

    def load():
        with open(scenario, encoding='utf-8') as f: return json.load(f)

    class H(socketserver.StreamRequestHandler):
        timeout = 30
        def send(self, text):
            self.wfile.write(text if isinstance(text, bytes) else text.encode('utf-8')); self.wfile.flush()
        def record(self, cmd, args):
            r = {'cmd': cmd, 'args': args}; seen.append(r)
            if log:
                with open(log, 'a', encoding='utf-8') as f: f.write(json.dumps(r) + '\n')
        def handle(self):
            s = load(); mode = s.get('mode', 'ok'); delay = float(s.get('delay', 1))
            msgs = s.get('messages', []); flags = [bool(m.get('seen')) for m in msgs]
            if mode == 'garbage': self.send('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi'); return
            if mode == 'slow': time.sleep(delay)
            greet = '* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] the stand-in is ready\r\n'
            if mode == 'drip':
                for ch in greet: self.send(ch); time.sleep(delay)
                return
            self.send(greet); authed = False; selected = False
            while True:
                try: raw = self.rfile.readline(65536)
                except OSError: return
                if not raw: return
                line = raw.decode('utf-8', 'replace').rstrip('\r\n')
                tag, _, rest = line.partition(' ')
                cmd, _, args = rest.partition(' ')
                cmd = cmd.upper()
                if cmd == 'LOGIN':
                    t = _tokens(args); self.record(cmd, [t[0] if t else '', '<password>'])
                else: self.record(cmd, args)
                if cmd == 'CAPABILITY':
                    self.send('* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n' + f'{tag} OK CAPABILITY done\r\n')
                elif cmd == 'NOOP': self.send(f'{tag} OK NOOP done\r\n')
                elif cmd == 'LOGOUT': self.send(f'* BYE logging out\r\n{tag} OK LOGOUT done\r\n'); return
                elif cmd == 'LOGIN':
                    t = _tokens(args)
                    if mode == 'refuse' or len(t) != 2 or t[0] != s.get('user') or t[1] != s.get('password'):
                        self.send(f'{tag} NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)\r\n'); continue
                    if mode == 'bye': return
                    authed = True; self.send(f'{tag} OK [CAPABILITY IMAP4rev1] Logged in\r\n')
                elif not authed: self.send(f'{tag} BAD log in first\r\n')
                elif cmd == 'STATUS':
                    unseen = sum(1 for f in flags if not f)
                    self.send(f'* STATUS INBOX (MESSAGES {len(msgs)} UNSEEN {unseen})\r\n{tag} OK STATUS done\r\n')
                elif cmd in ('EXAMINE', 'SELECT'):
                    if mode == 'noexamine': self.send(f'{tag} NO no such mailbox\r\n'); continue
                    selected = True
                    self.send(f'* FLAGS (\\Seen \\Answered \\Flagged \\Deleted \\Draft)\r\n* {len(msgs)} EXISTS\r\n* 0 RECENT\r\n'
                              f'* OK [UIDVALIDITY 1] ok\r\n{tag} OK [{"READ-ONLY" if cmd == "EXAMINE" else "READ-WRITE"}] done\r\n')
                elif cmd == 'STORE':
                    self.send(f'{tag} OK STORE recorded\r\n')
                elif cmd == 'FETCH' and selected:
                    rng, _, items = args.partition(' ')
                    a, _, b = rng.partition(':'); a = int(a); b = int(b or a)
                    fields = re.search(r'HEADER\.FIELDS \(([^)]*)\)', items, re.I)
                    fields = fields.group(1).upper().split() if fields else []
                    peek = 'BODY.PEEK[' in items.upper()
                    for i in range(max(1, a), min(len(msgs), b) + 1):
                        m = msgs[i - 1]
                        body = _header(m, fields)
                        if mode == 'huge': body = b'Subject: ' + b'x' * (2 << 20) + b'\r\n\r\n'
                        fl = '\\Seen' if flags[i - 1] else ''
                        self.send(f'* {i} FETCH (FLAGS ({fl}) BODY[HEADER.FIELDS ({" ".join(fields)})] {{{len(body)}}}\r\n'.encode() + body + b')\r\n')
                        if not peek: flags[i - 1] = True
                    self.send(f'{tag} OK FETCH done\r\n')
                else: self.send(f'{tag} BAD not understood\r\n')

    class S(socketserver.ThreadingMixIn, socketserver.TCPServer):
        daemon_threads = True; allow_reuse_address = True
        def get_request(self):
            sock, addr = super().get_request()
            if tls:
                ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); ctx.load_cert_chain(*tls)
                sock.settimeout(10)
                try: sock = ctx.wrap_socket(sock, server_side=True)
                except (ssl.SSLError, OSError): sock.close(); raise OSError('the client did not finish TLS')
            return sock, addr
        def handle_error(self, request, client_address): pass

    srv = S(("127.0.0.1", port), H); srv.seen = seen; srv.server_port = srv.server_address[1]
    return srv

def start(scenario, tls=None):
    """For a check in the same process: the server on a free port, already serving. Stop it with shutdown(), server_close()."""
    srv = make_server(0, scenario, tls)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv

if __name__ == '__main__':
    port, scen = int(sys.argv[1]), sys.argv[2]
    tls = (sys.argv[3], sys.argv[4]) if len(sys.argv) > 4 else None
    make_server(port, scen, tls, scen + '.seen.jsonl').serve_forever()
