"""Wait for an answer of the table's own API."""
import time


def until(page, script, arg=None, timeout=20000):
    """Repeat an async browser function until it answers true.

    Playwright's wait_for_function accepts the pending promise itself as true,
    so it never waits for an async function.
    """
    deadline = time.monotonic() + timeout / 1000
    while True:
        answer = page.evaluate(script, arg)
        if answer:
            return answer
        if time.monotonic() > deadline:
            raise AssertionError(f'Still false after {timeout} ms: {script[:160]} {arg}')
        page.wait_for_timeout(150)
