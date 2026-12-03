#!/usr/bin/env python3
"""Set up Bun for a TSUNAGI row that needs it, pinned by version and by the sha256 of the binary.

    python3 -I -B bun_setup.py <dir>      (run as a row's setup, in the row's cwd)

It installs the npm package @oven/bun-linux-x64 at VERSION into <dir> with install scripts off, checks that the binary
it unpacked has the sha256 pinned here, makes it executable, and checks that it reports VERSION. The row then runs
<dir>/node_modules/@oven/bun-linux-x64/bin/bun. Any difference stops the setup, so the row is not run on another Bun.
VERSION is the one the implementation's own CI pins (pipavlo82/recomputable-verification-receipts: oven-sh/setup-bun
with bun-version 1.3.14). The board runs on ubuntu-24.04 x64.
"""
import hashlib
import os
import subprocess
import sys

VERSION = "1.3.14"
PACKAGE = "@oven/bun-linux-x64"
# sha256 of package/bin/bun in @oven/bun-linux-x64-1.3.14.tgz (npm integrity
# sha512-7OVTAKvwfPmSbIV1HpdOoVVx5VRc427GuPPne93N6vk4eQBPId9nXmZDh9/zGaKPdbVjVtQSZafWQoUjx38Utw==)
BINARY_SHA256 = "9fd36f87e4b90b07632b987a2e4ec81ca15a62c81bf983190cea6d715be2ad74"


def main():
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    prefix = sys.argv[1]
    subprocess.run(["npm", "install", "--no-save", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", prefix,
                    "%s@%s" % (PACKAGE, VERSION)], check=True)
    binary = os.path.join(prefix, "node_modules", "@oven", "bun-linux-x64", "bin", "bun")
    with open(binary, "rb") as fh:
        got = hashlib.sha256(fh.read()).hexdigest()
    if got != BINARY_SHA256:
        raise SystemExit("bun %s binary sha256 %s, pinned %s" % (VERSION, got, BINARY_SHA256))
    os.chmod(binary, 0o755)
    reported = subprocess.run([binary, "--version"], check=True, capture_output=True, text=True).stdout.strip()
    if reported != VERSION:
        raise SystemExit("bun reports %r, pinned %s" % (reported, VERSION))
    print("bun %s at %s (sha256 %s)" % (reported, binary, got))
    return 0


if __name__ == "__main__":
    sys.exit(main())
