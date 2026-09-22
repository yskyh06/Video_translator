from .base import FatalTranslationError, TranslationContext, TranslationProvider


def create_provider(name: str, model_name: str) -> TranslationProvider:
    if name == "local_hymt":
        from .local_hymt import LocalHyMTProvider

        return LocalHyMTProvider(model_name)
    raise ValueError(f"Unknown translation provider: {name}")


__all__ = [
    "FatalTranslationError",
    "TranslationContext",
    "TranslationProvider",
    "create_provider",
]
