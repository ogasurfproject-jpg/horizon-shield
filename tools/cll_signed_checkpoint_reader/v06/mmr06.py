#!/usr/bin/env python3
"""HORIZON SHIELD, 2026-12-27. The MMR arithmetic that draft-mih-scitt-checkpointed-local-log-06 uses in checks 3, 4 and 8
of "Checking a Checkpoint", written from the python blocks of draft-ietf-scitt-receipts-mmr-profile-01 (Sections 6.2, 8.1.1,
9.2.1, 10.1 to 10.4 and the verification steps of a Receipt of consistency). The hash is a parameter: SHA-256 for MMR_SHA256,
SHA-384 for MMR_SHA384 (the CNSA 2.0 profile of -06). Nothing imported from the checkpointed-local-log repository.
"""
import hashlib


class Bad(Exception):
    pass


def bit_length(x): return x.bit_length()
def ones_count(x): return bin(x).count("1")


def index_height(i):
    pos = i + 1
    while pos & (pos + 1):
        pos -= (1 << (pos.bit_length() - 1)) - 1
    return pos.bit_length() - 1


def leaf_count(i):
    """number of leaves in MMR(i+1); its set bits are the heights of the peaks"""
    s = i + 1
    peaksize = (1 << bit_length(s)) - 1
    peakmap = 0
    while peaksize > 0:
        peakmap <<= 1
        if s >= peaksize:
            s -= peaksize
            peakmap |= 1
        peaksize >>= 1
    return peakmap


def mmr_size_for_leaf_count(leaves): return 2 * leaves - ones_count(leaves)


def complete(size):
    """size 0 is the empty log; otherwise mmr_size_for_leaf_count(leaf_count(size - 1)) == size (Section 10.4)"""
    return size == 0 or mmr_size_for_leaf_count(leaf_count(size - 1)) == size


def peak_count(size): return 0 if size == 0 else ones_count(leaf_count(size - 1))


def hash_pospair64(H, pos, a, b):
    return H(pos.to_bytes(8, "big") + a + b).digest()


def included_root(H, i, nodehash, proof):
    root = nodehash
    g = index_height(i)
    for sibling in proof:
        if index_height(i + 1) > g:
            i = i + 1
            root = hash_pospair64(H, i + 1, sibling, root)
        else:
            i = i + (2 << g)
            root = hash_pospair64(H, i + 1, root, sibling)
        g = g + 1
    return root


def consistent_roots(H, sizefrom, sizeto, accumulatorfrom, proofs):
    """Section 8.1.1, every '-> ERROR' comment raised as Bad"""
    if sizeto <= sizefrom: raise Bad("sizeto <= sizefrom")
    leavesto = leaf_count(sizeto - 1)
    if mmr_size_for_leaf_count(leavesto) != sizeto: raise Bad("sizeto is not a complete MMR size")
    leavesfrom = leaf_count(sizefrom - 1) if sizefrom > 0 else 0
    n = ones_count(leavesfrom)
    if len(accumulatorfrom) != n: raise Bad("accumulatorfrom length")
    if len(proofs) != n: raise Bad("number of consistency paths")
    nto = ones_count(leavesto)
    if n == 0: return [], nto
    split = bit_length(leavesfrom ^ leavesto) - 1
    roots = []; offset = 0; i = 0
    for h in range(bit_length(leavesfrom) - 1, split, -1):
        if not (leavesfrom >> h) & 1: continue
        if len(proofs[i]) != 0: raise Bad("a path above the split is not empty")
        roots.append(accumulatorfrom[i]); offset += (1 << (h + 1)) - 1; i += 1
    above = len(roots); root = None
    for h in range(split - 1, -1, -1):
        if not (leavesfrom >> h) & 1: continue
        if len(proofs[i]) != split - h: raise Bad("a path below the split has the wrong length")
        subtree = (1 << (h + 1)) - 1
        proven = included_root(H, offset + subtree - 1, accumulatorfrom[i], proofs[i])
        if i == above: root = proven
        elif proven != root: raise Bad("paths below the split do not reach one value")
        offset += subtree; i += 1
    if n > above: roots.append(root)
    return roots, nto - len(roots)


def split_nodes(b, N):
    return [bytes(b[k:k + N]) for k in range(0, len(b), N)]


def check8(H, N, prev_size, log_size, prev_commitment, commitment, proof):
    """check 8 of -06: proof is the decoded consistency-proof-content [tree-size-1, tree-size-2, paths, right-peaks]"""
    if not (isinstance(proof, list) and len(proof) == 4): raise Bad("consistency proof is not an array of four")
    t1, t2, paths, right = proof
    isu = lambda x: isinstance(x, int) and not isinstance(x, bool) and x >= 0
    if not (isu(t1) and isu(t2)): raise Bad("tree sizes are not unsigned integers")
    if t1 != prev_size or t2 != log_size: raise Bad("tree sizes are not prev_size and log_size")
    if not isinstance(paths, list) or not all(isinstance(p, list) for p in paths): raise Bad("consistency-paths")
    if not isinstance(right, list): raise Bad("right-peaks")
    for x in [y for p in paths for y in p] + right:
        if not isinstance(x, bytes) or len(x) != N: raise Bad("a node value is not %d bytes" % N)
    roots, nright = consistent_roots(H, prev_size, log_size, split_nodes(prev_commitment, N), paths)
    if len(right) != nright: raise Bad("number of right-peaks")
    if b"".join(roots + right) != commitment: raise Bad("the proven accumulator is not commitment")


SHA256, SHA384 = hashlib.sha256, hashlib.sha384
