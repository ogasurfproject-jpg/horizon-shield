# Every test, run by a job that finds them itself

`run_every.py` runs every test in this repository and every program's self test, each in its own folder. The workflow
[every-test.yml](../../.github/workflows/every-test.yml) runs it on every pull request and once a week, in four parts,
with the network cut.

```
python3 -I -B tools/tests/run_every.py --setup     # npm ci in four folders (needs the network, once)
python3 -I -B tools/tests/run_every.py             # everything; exit 0 only if all is well
python3 -I -B tools/tests/run_every.py --only vate # those whose path holds "vate"
python3 -I -B tools/tests/run_every.py --list      # what was found, and what is left out and why
```

You do not register a test. Name the file `something_test.py`, `something.test.mjs`, `test_something.py` or
`selftest.mjs`, or give a program a `--selftest`, and it is run from then on.

A test passes when it ends with exit code 0 and says something. One that ends with 0 in silence fails, because it has
shown nothing. One that fails is run once more alone, and a pass at the second try is reported. A test that leaves the
working tree changed fails too.

A test is stopped, together with everything it started, and fails, when it takes longer than 30 minutes, prints more than
64 MB, ends but leaves a process behind that holds its output open, or is the largest when the memory of the machine runs
out. The log says which one: each result is printed when it is there, and once a minute what is still running.

[run_every.json](run_every.json) is the only list, and it is a list of exceptions. Each has a reason that the tool checks
again on every run: a missing source that is here now, a package that can be imported now, a workflow that no longer names
the test, all make the run fail until the entry is taken out.
