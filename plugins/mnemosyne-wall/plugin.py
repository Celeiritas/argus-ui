# Library Wall: a thin server-plugin bridge to a standalone Mnemosyne library server (docs/mnemosyne.md).
# A bundled server plugin (docs/leafy-plugin.md): GET api/mnemosyne-wall/status (Today's line) and
# GET api/mnemosyne-wall/config (the section). Never touches plugins/memory/.
#
# Deployment settings stay on the server in ~/.config/argus-ui/mnemosyne.json (ARGUS_MNEMOSYNE_WALL points elsewhere),
# read on every request so changes take effect without a restart. Zero hostnames, ports, or paths are hardcoded.
import json, os, re
from urllib.parse import urlsplit

MAX_URL = 300
MODES = ('iframe', 'tab')
UNSAFE_URL = re.compile(r'[\s"\'<>\\`]')

LINES = {
    'ready': 'Library ready',
    'setup': 'Not set up yet: add a library address',
    'config': "Mnemosyne's Library settings could not be read",
}


def where(env=None):
    """Settings file path, read on every request. ARGUS_MNEMOSYNE_WALL points elsewhere; empty counts as unset."""
    env = os.environ if env is None else env
    override = os.path.expanduser(env.get('ARGUS_MNEMOSYNE_WALL') or '')
    if override:
        return override
    return os.path.join(os.path.expanduser('~'), '.config', 'argus-ui', 'mnemosyne.json')


def _has_control(text):
    return any(ord(c) < 0x20 or ord(c) == 0x7F for c in text)


def _valid_url(value):
    """Return a clean URL string, '' when omitted/blank, or None when invalid."""
    if value is None:
        return ''
    if not isinstance(value, str) or _has_control(value):
        return None
    s = value.strip()
    if not s:
        return ''
    if len(s) > MAX_URL or UNSAFE_URL.search(s):
        return None
    if s.startswith('/'):
        if s.startswith('//'):
            return None
        parts = urlsplit(s)
        if parts.scheme or parts.netloc:
            return None
        return s
    parts = urlsplit(s)
    if parts.scheme.lower() not in ('http', 'https') or not parts.netloc or not parts.hostname:
        return None
    try:
        port = parts.port
    except ValueError:
        return None
    if port is not None and not 1 <= port <= 65535:
        return None
    return s


def _valid_mode(value):
    """Return 'iframe' or 'tab', or None when invalid."""
    if value is None:
        return 'iframe'
    if isinstance(value, str) and value in MODES:
        return value
    return None


def _valid_own(value):
    """Return {'secure': bool, 'port': int} or None when omitted; False when invalid."""
    if value is None:
        return None
    if not isinstance(value, dict):
        return False
    if set(value.keys()) - {'secure', 'port'}:
        return False
    secure = value.get('secure')
    port = value.get('port')
    if not isinstance(secure, bool):
        return False
    if isinstance(port, bool) or not isinstance(port, int) or not 1 <= port <= 65535:
        return False
    return {'secure': secure, 'port': port}


def _empty(error=''):
    return {'configured': False, 'url': '', 'mode': 'iframe', 'own': None, 'error': error}


def settings(path):
    """Return (config_dict, state) where state is 'ready', 'setup', or 'config'."""
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
    except FileNotFoundError:
        return _empty(), 'setup'
    except (OSError, ValueError):
        return _empty(LINES['config']), 'config'
    if not isinstance(data, dict):
        return _empty(LINES['config']), 'config'

    url = _valid_url(data.get('url'))
    mode = _valid_mode(data.get('mode'))
    own = _valid_own(data.get('own'))
    if url is None or mode is None or own is False:
        return _empty(LINES['config']), 'config'
    if not url and own is None:
        return _empty(), 'setup'
    return {'configured': True, 'url': url, 'mode': mode, 'own': own, 'error': ''}, 'ready'


def get(path, query, ctx):
    if path == 'config':
        try:
            cfg, _ = settings(where())
            return 200, {'ok': True, **cfg}
        except Exception:
            return 200, {'ok': True, **_empty(LINES['config'])}
    if path == 'status':
        try:
            _, state = settings(where())
            return 200, {'line': LINES[state], 'needs': False, **({} if state == 'config' else {'news': False})}
        except Exception:
            return 200, {'line': LINES['config'], 'needs': False}
    return 404, {'ok': False, 'msg': 'not found'}
