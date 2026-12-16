import unittest
from unittest.mock import patch
from deploy import host


class HostTest(unittest.TestCase):
    def test_protected(self):
        for port in (22, 80, 443, 7777, 8787, 65536):
            with self.assertRaises(ValueError):
                host.rule('192.0.2.2', port, '-I')
        for source in ('127.0.0.1', '0.0.0.0/0', '::', 'example.com'):
            with self.assertRaises(ValueError):
                host.rule(source, 12345, '-I')
        self.assertIn('DROP', host.rule('192.0.2.2', 12345, '-I'))

    @patch.object(host, 'ports', return_value={'app': 18080})
    def test_routes(self, _):
        for slug in ('..', 'a/b', 'a\nrespond', '*', 'UPPER'):
            with self.assertRaises(ValueError):
                host.render([(slug, 'app', 3)])
        self.assertIn('/preview/site/', host.render([('site', 'app', 3)]))

    def test_unit(self):
        for unit in ('ssh', 'docker', '--all'):
            with self.assertRaises(ValueError):
                host.dispatch(dict(op='weight', unit=unit, weight=50))

    @patch.object(host, 'load', return_value=[])
    @patch.object(host, 'apply_rule')
    @patch.object(host, 'save', side_effect=OSError)
    def test_failed_write(self, _, apply, __):
        with self.assertRaises(OSError):
            host.firewall('block', ['192.0.2.1', 12345])
        self.assertEqual([x.args[1] for x in apply.call_args_list], [True, False])
