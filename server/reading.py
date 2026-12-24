"""One answer for everyone who asks. A question to systemctl can take 20 seconds when it hangs, and every open page asks: with an
attempt of its own for each, they queue until no connection is left (4.82.0). So nothing a page waits for asks systemctl
another way: the tasks (argus_ui.tasks()) and the mode (modes.py) are each one Reading."""
import concurrent.futures, threading, time

WAIT = 5          # seconds anyone waits for an answer: an open page gives up after 8 (core.js refresh())


class Reading:
    """What was last answered, or is being asked now, for who asks within `keep` seconds of when that question began. The question
    runs in a thread of its own: everyone who waits gets what it gives, its error too, or a TimeoutError after WAIT seconds. An
    error is not kept for who asks after it."""
    def __init__(self, keep):
        self.keep, self.lock, self.turn, self.last = keep, threading.Lock(), object(), (None, 0, None)     # last: the turn it began in, when, and its Future

    def forget(self):
        """Something may have changed: who asks from now on never gets an answer that began before this."""
        self.turn = object()

    def get(self, ask, now=None):
        now = time.monotonic() if now is None else now
        with self.lock:
            turn, at, answer = self.last
            if turn is not self.turn or now - at >= self.keep or (answer.done() and answer.exception()):
                answer = concurrent.futures.Future(); self.last = self.turn, now, answer
                threading.Thread(target=self.run, args=(ask, answer), daemon=True).start()
        try: return answer.result(WAIT)
        except concurrent.futures.TimeoutError as e: raise TimeoutError(str(e) or f'no answer within {WAIT} seconds') from e

    @staticmethod
    def run(ask, answer):
        try: answer.set_result(ask())
        except BaseException as e: answer.set_exception(e)
