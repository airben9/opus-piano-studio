"""
Phase 2 Model Training: LoRA SFT + Auxiliary Henle Difficulty Loss for Style-Controlled Piano Arrangement.
Designed for Google Cloud Vertex AI or single A100/RTX 4090 GPU.
"""

from __future__ import annotations
import argparse


def train(dataset_path: str, base_model: str, output_dir: str, epochs: int, batch_size: int) -> None:
    import torch
    import torch.nn as nn
    from datasets import load_dataset
    from peft import LoraConfig, get_peft_model
    from transformers import AutoModelForCausalLM, AutoTokenizer, Trainer, TrainingArguments

    tokenizer = AutoTokenizer.from_pretrained(base_model)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    model = AutoModelForCausalLM.from_pretrained(
        base_model,
        torch_dtype=torch.bfloat16 if torch.cuda.is_available() else torch.float32,
        device_map="auto",
    )

    lora_cfg = LoraConfig(
        r=32,
        lora_alpha=64,
        lora_dropout=0.05,
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
        task_type="CAUSAL_LM",
    )
    model = get_peft_model(model, lora_cfg)
    diff_head = nn.Linear(model.config.hidden_size, 9).to(model.device)

    ds = load_dataset("json", data_files=dataset_path, split="train")

    def tokenize_fn(batch):
        enc = tokenizer(batch["text"], truncation=True, max_length=2048, padding="max_length")
        enc["labels"] = [list(x) for x in enc["input_ids"]]
        enc["henle_label"] = [max(0, min(8, int(g) - 1)) for g in batch["henle_grade"]]
        return enc

    tok_ds = ds.map(tokenize_fn, batched=True, remove_columns=ds.column_names)

    class DifficultyAwareTrainer(Trainer):
        def compute_loss(self, model, inputs, return_outputs=False, **kwargs):
            henle_labels = inputs.pop("henle_label")
            outputs = model(**inputs, output_hidden_states=True)
            lm_loss = outputs.loss
            # Auxiliary difficulty prediction loss prevents conditioning collapse (Ramoneda et al., 2025)
            pooled = outputs.hidden_states[-1].mean(dim=1).to(diff_head.weight.dtype)
            diff_logits = diff_head(pooled)
            diff_loss = nn.functional.cross_entropy(diff_logits, henle_labels.to(diff_logits.device))
            loss = lm_loss + 0.15 * diff_loss
            return (loss, outputs) if return_outputs else loss

    args = TrainingArguments(
        output_dir=output_dir,
        num_train_epochs=epochs,
        per_device_train_batch_size=batch_size,
        gradient_accumulation_steps=4,
        learning_rate=2e-4,
        lr_scheduler_type="cosine",
        warmup_ratio=0.05,
        bf16=torch.cuda.is_available(),
        logging_steps=10,
        save_strategy="epoch",
        remove_unused_columns=False,
    )

    trainer = DifficultyAwareTrainer(model=model, args=args, train_dataset=tok_ds)
    trainer.train()
    model.save_pretrained(output_dir)
    tokenizer.save_pretrained(output_dir)
    print(f"Saved style- & difficulty-conditioned LoRA adapter -> {output_dir}")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--dataset", required=True)
    p.add_argument("--base-model", default="Qwen/Qwen2.5-3B")
    p.add_argument("--output-dir", default="./ml/checkpoints/style-lora")
    p.add_argument("--epochs", type=int, default=3)
    p.add_argument("--batch-size", type=int, default=2)
    args = p.parse_args()
    train(args.dataset, args.base_model, args.output_dir, args.epochs, args.batch_size)
