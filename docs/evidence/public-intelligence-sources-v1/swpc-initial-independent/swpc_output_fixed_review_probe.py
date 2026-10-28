import importlib.util
import json
import os
from pathlib import Path
import tempfile
from unittest import mock

SOURCE = '/workspace/orphic-public-swpc-capture/platform/industrial-data-platform/python/public_source_capture.py'
spec = importlib.util.spec_from_file_location('swpc_review', SOURCE)
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
draft = m.prepare_capture('review-tenant', b'[["time_tag","Kp","a_running","station_count"],["2026-10-28 00:00:00.000","1.00","3","8"]]', '2026-10-28T00:00:00.000Z')

with tempfile.TemporaryDirectory(prefix='swpc-fixed-parent-race-') as base_s:
    base = Path(base_s); parent = base / 'visible' / 'nested'; parent.mkdir(parents=True)
    alternate = base / 'alternate'; (alternate / 'nested').mkdir(parents=True)
    real_open = os.open; swapped = False; error = None
    def raced_open(path, flags, *args, **kwargs):
        global swapped
        if path == 'visible' and not swapped:
            swapped = True
            (base / 'visible').rename(base / 'visible.saved')
            (base / 'visible').symlink_to(alternate, target_is_directory=True)
        return real_open(path, flags, *args, **kwargs)
    with mock.patch.object(m.os, 'open', raced_open):
        try: m.publish_draft(parent / 'draft.json', draft)
        except (m.CaptureError, OSError) as exc: error = type(exc).__name__
    print(json.dumps({'probe': 'parent_intermediate_symlink_race', 'race_injected': swapped, 'refused': error, 'alternate_output': (alternate / 'nested' / 'draft.json').exists(), 'original_output': (base / 'visible.saved' / 'nested' / 'draft.json').exists()}))

with tempfile.TemporaryDirectory(prefix='swpc-fixed-temp-race-') as base_s:
    base = Path(base_s); marker = base / 'attacker-marker'; marker.write_text('attacker content')
    real_link = os.link; error = None
    def raced_link(src, dst, **kwargs):
        dir_fd = kwargs['dst_dir_fd']; tmp = next(name for name in os.listdir(dir_fd) if name.startswith('.swpc-capture-'))
        os.rename(tmp, 'attacker-stash', src_dir_fd=dir_fd, dst_dir_fd=dir_fd)
        os.symlink(str(marker), tmp, dir_fd=dir_fd)
        return real_link(src, dst, **kwargs)
    with mock.patch.object(m.os, 'link', raced_link):
        try: m.publish_draft(base / 'draft.json', draft)
        except (m.CaptureError, OSError) as exc: error = str(exc)
    print(json.dumps({'probe': 'temp_substitution_race', 'refused': error, 'failed_output_remains': os.path.lexists(base / 'draft.json'), 'attacker_target_untouched': marker.read_text() == 'attacker content'}))

with tempfile.TemporaryDirectory(prefix='swpc-fixed-parent-permissions-') as base_s:
    base = Path(base_s); base.chmod(0o777); error = None
    try: m.publish_draft(base / 'draft.json', draft)
    except (m.CaptureError, OSError) as exc: error = str(exc)
    print(json.dumps({'probe': 'world_writable_parent', 'refused': error, 'failed_output_remains': os.path.lexists(base / 'draft.json')}))
