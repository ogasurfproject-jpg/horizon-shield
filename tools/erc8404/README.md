# ERC-8404 canonical JSON on the TSUNAGI board

[ERC-8404](https://github.com/ethereum/ERCs/blob/9952d15e9791afe661e6e6d2510009d00e14035f/ERCS/erc-8404.md) (Recomputable
Verification Receipts, by Pavlo Tvardovskyi, Draft) derives every identity of a receipt (the claim, the evidence set,
the profile, the result) from exact canonical bytes, `rvr-canonical-json-v0`. Two implementations agree on a receipt
only when they agree on those bytes, byte for byte. This folder puts that question on the
[TSUNAGI board](../../ops/tsunagi/BOARD.md): the cases are the ERC's own, any implementation can answer them, and the
board scores every answer itself, every night (corpus `erc8404-rvr-canonical-json-v0`, parse `batch_canonical_referee`).

## Files

| file | what it is |
|---|---|
| `erc-8404_9952d15e.md` | The ERC at ethereum/ERCs commit `9952d15e` (2026-12-02), byte for byte, sha256 `2a3937f28fe36ec3962183608ae7af85e03fbaeb9e011d35603a4d67780b075d`. Its Copyright section waives all rights (CC0). |
| `erc8404_corpus.py` | Builds the corpus from that copy and nothing else: `../tsunagi/expected/erc8404-rvr-canonical-json-v0.json`, pinned by sha256 in `run_board.py`. It checks every digest the ERC states against the bytes the ERC states, and stops, saying where, when the text is not what it reads. `--check` says whether the corpus file is what the copy gives. |
| `erc8404_counterfactuals.py` | Readers that each break exactly one rule, and the cases each must fail (below). |
| `rvr_reader.py` | This project's reader: the canonical bytes of one JSON text, or a refusal and why. Python standard library only. One row on the board (`hs-rvr-reader`), not the referee. |
| `hs_v4_reader.py` | This project's reader of the bounded subject in the ERC-8404 V4 candidate's lab (pipavlo82/recomputable-verification-receipts 20227d88), written from the candidate's text without the lab's model code; it uses `rvr_reader.py` for the canonical bytes. One row on the board (`hs-erc8404-v4-reader`, corpus `erc8404-v4-lab-v0`), scored against the lab's own 109 expectations. Its docstring and the row's note say where it reads the text differently. |

## The cases (38)

Each case says in `from` where it comes from:

- **stated** (13): the ERC's Test Cases section gives the input, or describes it exactly, and its canonical bytes or
  digest. The table of canonical bytes, the six rows of the escape table as string values, the key order example, and
  the claim, evidence set and result of the identity example.
- **instance** (16): the ERC states the rule for a kind of input, and the case is one input of that kind. What must be
  refused (a JSON number in an object and in an array, a duplicate key written plainly and one that is a duplicate only
  after its escape is decoded, a lone high surrogate, a lone low one, a high one followed by an escape that is not a low
  one, and three kinds of invalid JSON), and the six escape spellings as object keys (the ERC: "Each input spelling is
  valid during canonicalization in either an object key or a string value").
- **derived** (9): the expected bytes are written out by hand from the output rules the ERC states. The `U+2028 U+2029`
  row with both characters escaped, the two arrays the ERC says must differ, the precomposed and decomposed `é` the ERC
  says must differ, `null` beside the booleans, and the three identity objects written loosely (members in reverse order,
  whitespace everywhere), which must give the stated bytes back.

Ten of the 38 are refusals. Nothing in the corpus comes from an implementation, this project's included.

The escape table and the key order example in the ERC's Test Cases were contributed by Toshikatsu of this project (the
ERC says so). The board uses them as the ERC states them, and what the ERC says is its author's to decide: when the ERC
changes, the corpus follows the new text, never the other way round.

## The contract

    input  @in   a JSON array      [{"name": "<case>", "input": "<one JSON text, as a string>"}, ...]
    output @out  a JSON object     {"<case>": {"canonical_hex": "<the canonical UTF-8 bytes, lower case hex>"}, ...}
                                   or {"<case>": {"rejected": true, "why": "<optional, recorded, not scored>"}}
                                   or {"<case>": {"error": "..."}} for a case you could not answer

The board compares every answer exactly with the corpus: the same bytes, or a refusal where the ERC refuses. An answer
of any other shape, an extra key, an error, a missing case or an extra case counts against you. Exit 0. In `board.json`
each case's `result` and `want` are `sha256:` and the digest of the bytes (for a stated case, the digest the ERC
states), or `rejected`; a wrong answer's bytes are kept in `got_hex`.

## Every rule has a case that can fail

The ERC asks a profile's conformance controls for "at least one counterfactual demonstrating that the evaluator can fail
for the intended semantic reason". `erc8404_counterfactuals.py` holds this corpus to that. It builds its own readers on
Python's `json` module, unrelated to `rvr_reader.py`. The one that keeps every rule must reproduce all 38 cases, and
each of the others must fail exactly the cases named for the rule it breaks:

| the reader | the rule it breaks | cases it fails |
|---|---|---|
| takes JSON numbers | JSON numbers are forbidden | 2 |
| keeps the last of two equal keys | 1, duplicate keys after decoding | 2 |
| passes lone surrogates through | 2, lone surrogates | 3 |
| normalises strings to NFC | 3, no normalization | 1 |
| sorts arrays | 6, array order | 2 |
| drops repeated array elements | 6, duplicates kept | 2 |
| orders keys by UTF-16 code units | 7, scalar value order | 1 |
| writes a space after commas and colons | 8, no whitespace | 17 |
| encodes the UTF-8 twice | 9, UTF-8 exactly once | 9 |
| escapes the solidus | the solidus is literal | 4 |
| escapes `U+2028` and `U+2029` | they are literal | 4 |
| writes the hex of a control escape in upper case | two lowercase hexadecimal digits | 2 |
| refuses the six-character escapes in its input | strict parsing decodes escapes | 12 |
| takes a trailing comma | strict parsing rejects invalid JSON | 1 |

The board's own test (`tools/tsunagi/run_board_test.py`) runs them through the board's scorer every time it runs.

## Put your implementation on the board

Open one pull request that adds a row to `tools/tsunagi/implementations.json`:

```json
{
  "id": "<your-id>",
  "ours": false,
  "author": "<your GitHub name>",
  "repo": "https://github.com/<you>/<repo>.git",
  "language": "<language>",
  "license": "<licence>",
  "runs": [
    {
      "corpus": "erc8404-rvr-canonical-json-v0",
      "cwd": "@impl",
      "cmd": ["<your command>", "@in", "@out"],
      "parse": "batch_canonical_referee",
      "total": 38
    }
  ]
}
```

The pull request runs your row at once (workflow `tsunagi-preview`, read-only token, no secrets) and shows the result in
its job summary. To try it before you push, from a clone of this repository:

    python3 tools/tsunagi/run_board.py --out /tmp/board --only <your-id> --local <your-id>=/path/to/your/checkout

After merge the row is on the next night's board, at your default branch head (or at a commit you pin with `"pin"`).

## What a green cell says

That this code, at this commit, gave the ERC's canonical bytes or refusal for every one of these 38 cases on that run.
Not that it verifies receipts, not that it is right on inputs outside the corpus, and nothing about who wrote it.

## When the ERC changes

Replace the copy here, its name and its pin in `erc8404_corpus.py` together, run `python3 -I erc8404_corpus.py --write`,
then set the new sha256 in `CANONICAL_CORPORA` in `run_board.py` and the new count in every row's `total`. The builder
stops on any text it does not read, and `run_board_test.py` holds the file, the pin and the counterfactuals to each other.
