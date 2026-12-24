# Test stand-in for Ariad-Node (the map of projects, a repo of its own): the second place on the bars (4.86.0), with news and no need.
def get(path, query, ctx):
    if path == 'status': return 200, {'line': '4 projects wait for you', 'needs': False}
    return 404, {'ok': False, 'msg': 'not found'}
def post(path, body, ctx): return 404, {'ok': False}
