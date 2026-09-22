import sys

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

from .base import FatalTranslationError, TranslationContext, TranslationProvider


LANGUAGE_NAMES = {
    "auto": "the target language",
    "ko": "Korean",
    "en": "English",
    "ja": "Japanese",
    "zh": "Chinese",
}


class LocalHyMTProvider(TranslationProvider):
    name = "local_hymt"

    def __init__(self, model_name: str) -> None:
        self.model_name = model_name
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        if self.device.type == "cuda":
            self.dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
        else:
            self.dtype = torch.float32

        print(
            f"Translation device: {self.device} ({self.dtype})",
            file=sys.stderr,
        )
        print(f"Loading translation model: {model_name}", file=sys.stderr)
        self.tokenizer = AutoTokenizer.from_pretrained(
            model_name, trust_remote_code=True
        )
        self.model = AutoModelForCausalLM.from_pretrained(
            model_name,
            dtype=self.dtype,
            trust_remote_code=True,
        ).to(self.device)
        self.model.eval()
        print("Translation model load: success", file=sys.stderr)

    def build_prompt(
        self,
        text: str,
        source_lang: str | None,
        target_lang: str,
        context: TranslationContext | None,
    ) -> str:
        target_name = LANGUAGE_NAMES.get(target_lang, target_lang)
        source_hint = "" if not source_lang or source_lang == "auto" else f"The source language is {LANGUAGE_NAMES.get(source_lang, source_lang)}.\n"
        return (
            "You are translating text appearing in a video.\n"
            f"{source_hint}Translate ONLY the following text naturally into {target_name}.\n"
            "Return only the translation.\n"
            "Do not explain, add quotation marks, or repeat the source.\n\n"
            f"TEXT TO TRANSLATE:\n{text}"
        )

    def translate(
        self,
        text: str,
        source_lang: str | None,
        target_lang: str,
        context: TranslationContext | None = None,
    ) -> str:
        print("Hy-MT step: prompt build", file=sys.stderr)
        prompt = self.build_prompt(text, source_lang, target_lang, context)
        messages = [{"role": "user", "content": prompt}]
        print("Hy-MT step: apply_chat_template", file=sys.stderr)
        inputs = self.tokenizer.apply_chat_template(
            messages,
            tokenize=True,
            add_generation_prompt=False,
            return_dict=True,
            return_tensors="pt",
        )
        print("Hy-MT step: input device move", file=sys.stderr)
        inputs = inputs.to(self.device)
        print("Hy-MT step: model.generate", file=sys.stderr)
        try:
            with torch.inference_mode():
                output_ids = self.model.generate(
                    **inputs,
                    max_new_tokens=256,
                    do_sample=False,
                    repetition_penalty=1.05,
                    pad_token_id=self.tokenizer.eos_token_id,
                )
        except torch.cuda.OutOfMemoryError as error:
            raise FatalTranslationError("CUDA out of memory during translation") from error

        print("Hy-MT step: decode", file=sys.stderr)
        input_length = inputs["input_ids"].shape[1]
        generated_ids = output_ids[0, input_length:]
        translated = self.tokenizer.decode(
            generated_ids, skip_special_tokens=True
        ).strip()
        if not translated:
            raise RuntimeError("Model returned an empty translation")
        return translated
