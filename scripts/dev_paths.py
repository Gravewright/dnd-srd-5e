"""Resolve an optional VTT host checkout for integration tests."""
import json
import os
from pathlib import Path


SYSTEM_ROOT = Path(__file__).resolve().parents[1]


def _is_host(path):
    return (path / 'config/settings.py').is_file() and (path / 'gravewright/modules').is_dir()


def module_api(host):
    """The version of the module API of this host."""
    return json.loads((host / 'gravewright/modules/contracts/frontend.json').read_text(encoding='utf-8'))['version']


def require_module_api(host):
    """Refuse a host whose module API this package was not written for."""
    version = module_api(host)
    if version.split('.')[:2] != ['1', '0']:
        raise SystemExit(f'This system needs module API 1.0 (Gravewright 0.6.0 or newer); {host} has {version}.')
    return host


def host_root(*, required=False):
    """Use an explicit VTT source checkout, or the one this checkout sits in."""
    configured = os.environ.get('GRAVEWRIGHT_TEST_HOST_ROOT')
    if configured:
        candidate = Path(configured).expanduser().resolve()
        if not _is_host(candidate):
            raise SystemExit('GRAVEWRIGHT_TEST_HOST_ROOT must point to a Gravewright VTT source checkout.')
        return require_module_api(candidate)
    for candidate in SYSTEM_ROOT.parents:
        if _is_host(candidate):
            return require_module_api(candidate)
    if required:
        raise SystemExit('This integration test needs a Gravewright VTT source checkout. Set GRAVEWRIGHT_TEST_HOST_ROOT to its root; no host code is bundled in this system.')
    return None
