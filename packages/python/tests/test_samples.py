"""The code in the README runs and prints what the README says."""

import runpy
from pathlib import Path


def test_quickstart(capsys):
    runpy.run_path(str(Path(__file__).parent / "samples" / "quickstart.py"))
    assert capsys.readouterr().out == (
        "Refund 180 € for order 1042\n"
        'A human reviewer changed the arguments before approving: {"amount": 120.0}\n'
        "Refunded 120 € for order 1042\n"
    )
