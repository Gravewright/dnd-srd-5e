"""Wait for an answer of the table's own API, and close the windows this system opens."""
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


WINDOW = '.gw-module-window'


def close_window(modal):
    """Press the close control of the host window around a part of this system."""
    modal.locator('xpath=ancestor-or-self::*[contains(concat(" ",@class," ")," gw-module-window ")]').locator('> header [data-close]').click()


def close_windows(page, part):
    """Close every window holding `part`, the last opened first."""
    windows = page.locator(WINDOW).filter(has=page.locator(part))
    while count := windows.count():
        windows.nth(count - 1).locator('> header [data-close]').click()
        page.wait_for_timeout(50)


def keep_entry_closed(page):
    """Close the host's entry preferences whenever they cover the table."""
    page.add_locator_handler(page.locator('.entry-preferences-modal'), lambda modal: modal.locator('[data-close]').click())
