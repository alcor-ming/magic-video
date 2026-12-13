from threading import Event

from contracts.generation.canonical import ContractError
from contracts.provider.protocol import describe
from core.ports.providers.local import OfflineTest


class Controlled(OfflineTest):
    def __init__(self):
        self.calls = []
        self.started, self.proceed = Event(), Event()
        self.proceed.set()
        self.outcome = None
        self.description = super().describe()

    def describe(self):
        return self.description

    def execute(self, request):
        self.calls.append(request)
        self.started.set()
        if not self.proceed.wait(10):
            raise TimeoutError
        if self.outcome == "interrupted":
            raise ConnectionError
        if isinstance(self.outcome, str):
            raise ContractError(self.outcome)
        if self.outcome is not None:
            return self.outcome
        return super().execute(request)

    def restrict(self, capability):
        self.description = describe([capability])
