from abc import ABC, abstractmethod
from dataclasses import dataclass


@dataclass(frozen=True)
class TranslationContext:
    previous_text: str | None = None
    current_text: str | None = None
    next_text: str | None = None


class FatalTranslationError(RuntimeError):
    """Raised when the provider cannot continue translating."""


class TranslationProvider(ABC):
    name: str
    model_name: str

    @abstractmethod
    def translate(
        self,
        text: str,
        source_lang: str | None,
        target_lang: str,
        context: TranslationContext | None = None,
    ) -> str:
        raise NotImplementedError
