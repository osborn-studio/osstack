"""SPEC MODEL ONLY. No Git, OSStack, network, filesystem inspection or registration.

Graph/hash logic consumes synthetic inspector observations supplied by tests.
jsonschema checks the proposed local envelope, not authentication or Git evidence.
This same-author model is not a formal independent oracle or runtime implementation.
"""
import copy
import hashlib
import json
from pathlib import Path
from jsonschema import Draft202012Validator

HERE = Path(__file__).parent
SCHEMA = json.loads((HERE / 'contract.schema.json').read_text())
REQUEST = Draft202012Validator(SCHEMA['$defs']['request'])
MAX_INPUT = 262144


class SpecError(Exception):
    pass


def fail(code):
    raise SpecError(code)


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def snapshot_digest(value):
    """Mirror old projection: files sort, dependency array deliberately unchanged."""
    value = copy.deepcopy(value)
    value['files'].sort(key=lambda row: row['path'].encode('utf-8'))
    return sha(('osstack.joint.source-snapshot.v1\n' + canonical(value)).encode('utf-8'))


def parse_request(raw):
    if not isinstance(raw, bytes) or len(raw) > MAX_INPUT or raw.startswith(b'\xef\xbb\xbf'):
        fail('INVALID_INPUT')
    def bad(_):
        fail('INVALID_INPUT')
    def integer(text):
        value = int(text)
        if text == '-0' or abs(value) > 9007199254740991:
            fail('INVALID_INPUT')
        return value
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result or not key.isascii():
                fail('INVALID_INPUT')
            result[key] = value
        return result
    def strings(value, depth=0):
        if depth > 64:
            fail('INVALID_INPUT')
        if isinstance(value, str) and any(0xD800 <= ord(char) <= 0xDFFF for char in value):
            fail('INVALID_INPUT')
        if isinstance(value, dict):
            for child in value.values():
                strings(child, depth + 1)
        if isinstance(value, list):
            for child in value:
                strings(child, depth + 1)
    try:
        value = json.loads(raw.decode('utf-8', errors='strict'), object_pairs_hook=pairs,
                           parse_int=integer, parse_float=bad, parse_constant=bad)
        strings(value)
        if not REQUEST.is_valid(value):
            fail('INVALID_INPUT')
        return value
    except (ValueError, UnicodeError, RecursionError):
        fail('INVALID_INPUT')


def safe_ref(value):
    return value.strip() == value and not any(ord(c) < 32 or ord(c) == 127 for c in value)


def safe_path(value, root=False):
    if root and value == '.':
        return True
    return len(value.encode('utf-8')) <= 512 and len(value.split('/')) <= 64 and not any(c in value for c in '\\:') and not value.startswith('/') and not any(ord(c) < 32 or ord(c) == 127 for c in value) and all(part not in ['', '.', '..'] and part.lower() != '.git' and not part.endswith(('.', ' ')) for part in value.split('/'))


def evaluate(raw, observe, host_context):
    """Observe is a test callback, not an implementation of inspectGitSource."""
    try:
        request = parse_request(raw)
        limits = request['limits']
        nodes = {}
        for node in request['nodes']:
            ident = node['repository']
            if not safe_ref(ident) or not safe_path(node['subdir'], True) or not all(safe_path(path) for path in node['license_paths']):
                fail('INVALID_INPUT')
            if ident in nodes:
                left, right = copy.deepcopy(nodes[ident]), copy.deepcopy(node)
                left['license_paths'].sort(key=lambda path: path.encode())
                right['license_paths'].sort(key=lambda path: path.encode())
                fail('INVALID_INPUT' if left == right else 'IDENTITY_CONFLICT')
            nodes[ident] = node
        root = request['root']
        if root not in nodes:
            fail('UNKNOWN_NODE')
        if len(nodes) > limits['max_nodes'] or len(request['edges']) > limits['max_edges']:
            fail('RESOURCE_LIMIT')
        adjacency = {key: [] for key in nodes}
        indegree = {key: 0 for key in nodes}
        seen_edges = set()
        for edge in request['edges']:
            pair = (edge['from'], edge['to'])
            if any(key not in nodes for key in pair):
                fail('UNKNOWN_NODE')
            if pair in seen_edges:
                fail('DUPLICATE_EDGE')
            seen_edges.add(pair)
            adjacency[pair[0]].append(pair[1])
            indegree[pair[1]] += 1
        reachable, pending = set(), [root]
        while pending:
            node = pending.pop()
            if node in reachable:
                continue
            reachable.add(node)
            pending.extend(adjacency[node])
        if reachable != set(nodes):
            fail('UNREACHABLE_NODE')
        queue = sorted(key for key in nodes if not indegree[key])
        order, depths = [], {root: 0}
        while queue:
            node = queue.pop(0)
            order.append(node)
            for child in adjacency[node]:
                depths[child] = max(depths.get(child, 0), depths[node] + 1)
                indegree[child] -= 1
                if not indegree[child]:
                    queue.append(child)
        if len(order) != len(nodes):
            fail('CYCLE')
        depth = max(depths.values())
        if depth > limits['max_depth']:
            fail('RESOURCE_LIMIT')
        observations, sizes = {}, {}
        metrics = {'nodes': len(nodes), 'edges': len(seen_edges), 'max_depth': depth,
                   'selected_files': 0, 'logical_bytes': 0, 'read_bytes': 0, 'elapsed_ms': 0}
        # Stable request traversal is not a dependency execution order.
        for ident in [root] + sorted(key for key in nodes if key != root):
            observed = copy.deepcopy(observe(ident))
            if 'error' in observed:
                if observed['error'] not in SCHEMA['$defs']['failure']['properties']['code']['enum']:
                    fail('INTERNAL')
                fail(observed['error'])
            pin, node = observed['pin'], nodes[ident]
            if any(pin[key] != node[key] for key in ['repository', 'commit', 'subdir']):
                fail('INSPECTION_MISMATCH')
            expected = node.get('expected_content_sha256')
            if expected is not None and pin['content_sha256'] != expected:
                fail('CONTENT_DRIFT')
            if observed['repository_identity'] != 'caller_asserted' or observed['expected_digest_checked'] != (expected is not None):
                fail('INSPECTION_MISMATCH')
            observations[ident] = observed
            sizes[ident] = sum(file['bytes'] for file in observed['files'])
            metrics['selected_files'] += len(observed['files'])
            metrics['read_bytes'] += observed['read_bytes']
            metrics['elapsed_ms'] += observed['elapsed_ms']
            if metrics['elapsed_ms'] > limits['max_wall_ms']:
                fail('SOURCE_TIMEOUT')
            if metrics['selected_files'] > limits['max_total_files'] or metrics['read_bytes'] > limits['max_read_bytes']:
                fail('RESOURCE_LIMIT')
        metrics['logical_bytes'] = sizes[root] + sum(sizes[target] for _, target in seen_edges)
        if metrics['logical_bytes'] > limits['max_logical_bytes']:
            fail('RESOURCE_LIMIT')
        pins = sorted((observations[key]['pin'] for key in nodes if key != root), key=lambda pin: canonical(pin).encode('utf-8'))
        files = [{key: file[key] for key in ['path', 'mode', 'blob']} for file in observations[root]['files']]
        files.sort(key=lambda file: file['path'].encode('utf-8'))
        snapshot = {'kind': 'source_snapshot', 'schema_version': 1, 'pin': observations[root]['pin'], 'files': files, 'dependencies': pins}
        node_records = [{key: observations[ident][key] for key in ['inspection_ref', 'inspection_digest', 'repository_identity', 'expected_digest_checked']} | {'repository': ident} for ident in sorted(nodes)]
        result = {'kind': 'adoption_closure_observation', 'schema_version': 1,
                  'snapshot': snapshot, 'snapshot_digest': snapshot_digest(snapshot),
                  'provenance': {'request_sha256': sha(raw), **host_context},
                  'node_records': node_records,
                  'edges': sorted(request['edges'], key=lambda edge: canonical(edge).encode('utf-8')), 'metrics': metrics}
        if not Draft202012Validator(SCHEMA['$defs']['success']).is_valid(result):
            fail('INSPECTION_MISMATCH')
        return result
    except SpecError as error:
        return {'kind': 'adoption_closure_error', 'schema_version': 1,
                'code': str(error), 'retryable': str(error) == 'SOURCE_TIMEOUT'}
