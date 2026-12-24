"""One answer for everyone who asks. A question to systemctl can take 20 seconds when it hangs, and every open page asks: with an
attempt of its own for each, they queue until no connection is left (4.82.0). So nothing a page waits for asks systemctl
another way: the tasks (argus_ui.tasks()) and the mode (modes.py) are each one Reading. How long to wait is for who asks to say: a
page can wait a few seconds, the morning message and the phone need the real answer."""
import concurrent.futures, threading, time

PAGE = 7          # seconds an answer to a page may wait, for all it asks here together: an open page gives up after 8 (core.js refresh())
OLD = 60          # seconds: who cannot wait for a slow answer gets the one before it, when that is not older than this


def page_limit():
    """The `until` of who answers a page that is open now."""
    return time.monotonic() + PAGE


class Reading:
    """What was last answered, for who asks within `keep` seconds of when that question began, or what is being asked now: one question
    at a time. It runs in a thread of its own and everyone who waits gets what it gives, its error too. An error is not kept for who
    asks after it."""
    def __init__(self, keep):
        self.keep, self.lock, self.turn = keep, threading.Lock(), object()
        self.last = self.before = None, 0, None          # the newest question, and the newest answer before it: the turn it began in, when, and its Future

    def forget(self):
        """Something may have changed: who asks from now on never gets an answer that began before this."""
        self.turn = object()

    def get(self, ask, until=None, now=None):
        """until: when who asks stops waiting (time.monotonic()); None: he waits for the answer or its error, which `ask` sees to."""
        now = time.monotonic() if now is None else now
        with self.lock:
            turn, at, answer = self.last
            good = answer and answer.done() and not answer.exception()
            if turn is not self.turn or answer.done() and (not good or now - at >= self.keep):
                if good: self.before = self.last
                answer = concurrent.futures.Future(); self.last = self.turn, now, answer
                threading.Thread(target=self.run, args=(ask, answer), daemon=True).start()
            mine, (turn, at, before) = self.turn, self.before
        try: return answer.result(None if until is None else max(0, until - time.monotonic()))
        except concurrent.futures.TimeoutError as e:
            if answer.done(): return answer.result()         # it came at the last moment, or this is its own error
            if turn is mine and now - at < OLD: return before.result()
            raise TimeoutError('systemctl has not answered yet') from e

    @staticmethod
    def run(ask, answer):
        try: answer.set_result(ask())
        except BaseException as e: answer.set_exception(e)
