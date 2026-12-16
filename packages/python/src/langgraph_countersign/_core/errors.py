class CountersignError(Exception):
    """Base class for errors raised by this package."""


class NotFound(CountersignError):
    """No approval exists under the given id."""


class Conflict(CountersignError):
    """The approval is not in the state, or at the version, the caller expected."""


class Busy(Conflict):
    """Another worker is executing this approval right now."""


class InvalidEdit(CountersignError):
    """A reviewer's edit touches a field that is not editable, or does not validate."""


class Tampered(CountersignError):
    """The stored actions no longer match what was approved."""


class Refused(Exception):
    """Raise from a handler or guarded tool when the action cannot be performed
    and retrying will not help. The approval ends as ``failed``."""
