"""Specification checks, not product acceptance or independent qualification."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest
from jsonschema import Draft202012Validator

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('closure_spec_model', HERE / 'reference-model.py')
model = importlib.util.module_from_spec(spec)
spec.loader.exec_module(model)
FIXTURE = json.loads((HERE / 'cases.json').read_text())
LOCK = json.loads((HERE / 'source-lock.json').read_text())


class ClosureSpecification(unittest.TestCase):
    def run_request(self, row, raw=None):
        reads = []
        def observe(ident):
            reads.append(ident)
            return row['observations'].get(ident, {'error': 'OBJECT_UNAVAILABLE'})
        return model.evaluate((raw or row['request_raw']).encode('utf-8'), observe, FIXTURE['host_context']), reads

    def test_frozen_spec_material(self):
        self.assertEqual(len(FIXTURE['cases']), 14)
        self.assertEqual(len({row['id'] for row in FIXTURE['cases']}), 14)
        self.assertEqual(hashlib.sha256((HERE / 'cases.json').read_bytes()).hexdigest(), LOCK['fixture_sha256'])
        self.assertEqual(hashlib.sha256((HERE / 'contract.schema.json').read_bytes()).hexdigest(), LOCK['schema_sha256'])
        self.assertFalse(LOCK['gate_pass'])
        self.assertEqual(LOCK['runtime_cases_executed'], 0)
        Draft202012Validator.check_schema(model.SCHEMA)

    def test_fourteen_frozen_case_groups(self):
        for row in FIXTURE['cases']:
            with self.subTest(case=row['id']):
                expected = row['expected']
                if expected['code'] == 'COMPAT':
                    self.assertEqual(model.snapshot_digest(row['snapshot']), expected['digest'])
                    self.assertEqual(model.snapshot_digest(row['comparison_snapshot']), expected['comparison_digest'])
                    self.assertNotEqual(expected['digest'], expected['comparison_digest'])
                    continue
                result, reads = self.run_request(row)
                if expected['code'] != 'OK':
                    self.assertEqual(result, {'kind': 'adoption_closure_error', 'schema_version': 1, 'code': expected['code'], 'retryable': False})
                    if row['id'] != 'C30-N7':
                        self.assertEqual(reads, [])
                    continue
                self.assertEqual(result['kind'], 'adoption_closure_observation')
                self.assertEqual(result['snapshot_digest'], expected['snapshot_digest'])
                self.assertEqual(result['metrics'], expected['metrics'])
                self.assertEqual([pin['repository'] for pin in result['snapshot']['dependencies']], expected['dependencies'])
                self.assertEqual(len(reads), len(set(reads)))
                self.assertEqual(set(reads), {node['repository'] for node in json.loads(row['request_raw'])['nodes']})
                self.assertTrue(Draft202012Validator(model.SCHEMA['$defs']['success']).is_valid(result))
                if 'comparison_raw' in row:
                    other, _ = self.run_request(row, row['comparison_raw'])
                    self.assertEqual(other['snapshot_digest'], result['snapshot_digest'])
                    self.assertNotEqual(other['provenance']['request_sha256'], result['provenance']['request_sha256'])
                    if row['id'] == 'C30-PROOF':
                        self.assertNotEqual(other['edges'], result['edges'])
                if 'unused_observation' in expected:
                    self.assertNotIn(expected['unused_observation'], reads)
                    changed = copy.deepcopy(row)
                    changed['observations'][expected['unused_observation']] = {'error': 'UNSAFE_ENTRY'}
                    self.assertEqual(self.run_request(changed)[0], result)

    def test_unknown_fields_and_noncanonical_raw_are_not_host_inputs(self):
        row = FIXTURE['cases'][0]
        for raw in ['{"schema_version":1,"schema_version":1}', 'NaN', '-0', '\ufeff{}', '{"root":"\\ud800"}']:
            with self.subTest(raw=raw):
                result, reads = self.run_request(row, raw)
                self.assertEqual(result['code'], 'INVALID_INPUT')
                self.assertEqual(reads, [])
        request = json.loads(row['request_raw'])
        for field, value in [('authority', 'authenticated'), ('trusted_identity_map', {'evil':'/outside'}), ('allow_install', True)]:
            changed = copy.deepcopy(request); changed[field] = value
            self.assertEqual(self.run_request(row, model.canonical(changed))[0]['code'], 'INVALID_INPUT')
        self.assertEqual(model.evaluate(b' ' * (model.MAX_INPUT + 1), None, {})['code'], 'INVALID_INPUT')

    def test_budget_counters_and_timeout_are_separate(self):
        row = next(row for row in FIXTURE['cases'] if row['id'] == 'C30-P3')
        for key, too_small, code in [('max_nodes',3,'RESOURCE_LIMIT'),('max_total_files',7,'RESOURCE_LIMIT'),('max_logical_bytes',24,'RESOURCE_LIMIT'),('max_read_bytes',35,'RESOURCE_LIMIT'),('max_wall_ms',3,'SOURCE_TIMEOUT')]:
            request = json.loads(row['request_raw']); request['limits'][key] = too_small
            result, _ = self.run_request(row, model.canonical(request))
            self.assertEqual(result['code'], code)
            self.assertEqual(result['retryable'], code == 'SOURCE_TIMEOUT')
            self.assertNotIn('snapshot', result)

    def test_observation_identity_and_expected_digest_do_not_upgrade(self):
        row = copy.deepcopy(next(row for row in FIXTURE['cases'] if row['id'] == 'C30-P4'))
        row['observations']['fixture/B']['repository_identity'] = 'authenticated'
        self.assertEqual(self.run_request(row)[0]['code'], 'INSPECTION_MISMATCH')
        row['observations']['fixture/B']['repository_identity'] = 'caller_asserted'
        req = json.loads(row['request_raw']); req['nodes'][1]['expected_content_sha256'] = 'f' * 64
        self.assertEqual(self.run_request(row, model.canonical(req))[0]['code'], 'CONTENT_DRIFT')
        req['nodes'][1]['expected_content_sha256'] = 'b' * 64
        self.assertEqual(self.run_request(row, model.canonical(req))[0]['code'], 'INSPECTION_MISMATCH')
        row['observations']['fixture/B']['expected_digest_checked'] = True
        result, _ = self.run_request(row, model.canonical(req))
        self.assertEqual(result['kind'], 'adoption_closure_observation')

    def test_machine_result_rejects_partial_error_and_false_authority(self):
        error = {'kind':'adoption_closure_error','schema_version':1,'code':'CYCLE','retryable':False}
        validator = Draft202012Validator(model.SCHEMA['$defs']['failure'])
        self.assertTrue(validator.is_valid(error))
        self.assertFalse(validator.is_valid({**error,'snapshot':{}}))
        result, _ = self.run_request(FIXTURE['cases'][0])
        result['host_qualified'] = True
        self.assertFalse(Draft202012Validator(model.SCHEMA['$defs']['success']).is_valid(result))


if __name__ == '__main__':
    unittest.main()
