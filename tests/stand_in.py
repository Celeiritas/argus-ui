"""A systemctl for tests that need no units: it says nothing and ends with `code` (0: it answered; else: it failed)."""
import os


def systemctl(folder, code=0):
    f = os.path.join(folder, f'systemctl-{code}' + ('.cmd' if os.name == 'nt' else ''))
    with open(f, 'w') as h: h.write(f'@exit /b {code}\n' if os.name == 'nt' else f'#!/bin/sh\nexit {code}\n')
    os.chmod(f, 0o755)
    return f
