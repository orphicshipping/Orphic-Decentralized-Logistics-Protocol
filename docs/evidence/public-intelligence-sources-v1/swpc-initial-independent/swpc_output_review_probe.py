import importlib.util
import json
import os
from pathlib import Path
import tempfile
from unittest import mock

SOURCE = '/workspace/orphic-public-swpc-capture/platform/industrial-data-platform/python/public_source_capture.py'
spec = importlib.util.spec_from_file_location('swpc_review', SOURCE)
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
draft = m.prepare_capture('review-tenant', b'[["time_tag","Kp","a_running","station_count"],["2026-10-28 00:00:00.000","1.00","3","8"]]', '2026-10-28T00:00:00.000Z')

with tempfile.TemporaryDirectory(prefix='swpc-parent-race-') as base_s:
    base = Path(base_s)
    parent = base / 'visible' / 'nested'
    parent.mkdir(parents=True)
    alternate = base / 'alternate'
    (alternate / 'nested').mkdir(parents=True)
    real_open = os.open
    swapped = False
    def raced_open(path, flags, *args, **kwargs):
        global swapped
        if Path(path) == parent and not swapped:
            swapped = True
            (base / 'visible').rename(base / 'visible.saved')
            (base / 'visible').symlink_to(alternate, target_is_directory=True)
        return real_open(path, flags, *args, **kwargs)
    with mock.patch.object(m.os, 'open', raced_open):
        m.publish_draft(parent / 'draft.json', draft)
    print(json.dumps({'probe': 'parent_intermediate_symlink_race', 'publish_returned_success': True, 'output_in_alternate': (alternate / 'nested' / 'draft.json').is_file(), 'parent_now_has_symlink': (base / 'visible').is_symlink()}))

with tempfile.TemporaryDirectory(prefix='swpc-temp-race-') as base_s:
    base = Path(base_s)
    marker = base / 'attacker-marker'
    marker.write_text('attacker content')
    real_link = os.link
    def raced_link(src, dst, **kwargs):
        dir_fd = kwargs['src_dir_fd']
        os.unlink(src, dir_fd=dir_fd)
        os.symlink(str(marker), src, dir_fd=dir_fd)
        return real_link(src, dst, **kwargs)
    error = None
    with mock.patch.object(m.os, 'link', raced_link):
        try:
            m.publish_draft(base / 'draft.json', draft)
        except m.CaptureError as exc:
            error = str(exc)
    print(json.dumps({'probe': 'temp_substitution_race', 'error': error, 'failed_output_remains': os.path.lexists(base / 'draft.json'), 'output_is_symlink': (base / 'draft.json').is_symlink()}))
