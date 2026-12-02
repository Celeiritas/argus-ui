# Test stand-in for a server plugin installed without its page.js (Chiron 0.2.0, 2026-11-18): LeafyGrove leaves it out
# and its log says why, once (4.72.1, tests/plugins.test.js and tests/plugin_skip_test.py).
def get(path, query, ctx):
    return 200, {"never": "reached"}
