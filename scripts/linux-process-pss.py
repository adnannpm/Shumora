#!/usr/bin/env python3
"""Sample the PSS of a Linux desktop process and its descendants in MiB."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
from statistics import median
from time import sleep


def tree(root):
    children = defaultdict(list)
    for path in Path('/proc').glob('[0-9]*/status'):
        try:
            for line in path.read_text().splitlines():
                if line.startswith('PPid:'):
                    children[int(line.split()[1])].append(int(path.parent.name))
                    break
        except (OSError, ValueError):
            continue
    pending = [root]
    seen = set()
    while pending:
        pid = pending.pop()
        if pid not in seen:
            seen.add(pid)
            pending.extend(children[pid])
    return seen


def sample(root):
    total = 0
    included = []
    for pid in sorted(tree(root)):
        directory = Path('/proc') / str(pid)
        try:
            status = (directory / 'smaps_rollup').read_text()
            pss = int(next(line for line in status.splitlines() if line.startswith('Pss:')).split()[1])
        except (FileNotFoundError, ProcessLookupError):
            if pid == root:
                raise SystemExit(f'Root process {root} no longer exists') from None
            continue
        included.append(pid)
        total += pss
    return {'pss_mib': round(total / 1024, 2), 'pids': included}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pid', type=int, help='PID of the main desktop executable, not the shell or build process')
    parser.add_argument('--samples', type=int, default=3)
    parser.add_argument('--interval', type=float, default=1)
    args = parser.parse_args()
    if args.pid <= 0 or args.samples < 1 or args.interval < 0:
        parser.error('pid and samples must be positive; interval cannot be negative')
    results = []
    for index in range(args.samples):
        if index:
            sleep(args.interval)
        results.append(sample(args.pid))
    print(json.dumps({'median_pss_mib': median(row['pss_mib'] for row in results), 'samples': results}))


if __name__ == '__main__':
    main()
