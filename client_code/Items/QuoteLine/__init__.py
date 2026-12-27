from anvil import *

from ._anvil_designer import QuoteLineTemplate


class QuoteLine(QuoteLineTemplate):
    """A quote's line as the client reads it."""

    def __init__(self, **properties):
        super().__init__(**properties)
