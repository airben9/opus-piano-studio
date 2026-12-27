# Phase 2: Custom Style- & Difficulty-Conditioned Neural Piano Arranger

This toolkit implements the fine-tuning blueprint from the architectural proposal for training a custom score-native symbolic Transformer (bar-interleaved `LeadSheet -> Two-Staff Notated Piano Score`) on Google Cloud Vertex AI or an A100/RTX 4090 GPU.

## Pipeline Overview

1. **Self-Supervised Reduction (`prepare_dataset.py`)**
   - Takes high-quality engraved solo piano scores (`.mxl` / `.musicxml` / `.abc`) from open corpora (**PDMX**, **OpenScore**, **Mutopia**, **POP909**, **PiJAMA**, or your own legally owned sheet music folder).
   - Automatically extracts the bar-aligned **Lead Sheet** (skyline top-voice melody + beat-level chord symbols + key + meter + bar energy).
   - Computes an automated **Henle 1–9 Difficulty Label** (hand-span percentiles, polyphony density, rhythmic subdivision entropy, leap velocity).
   - Emits bar-interleaved JSONL training sequences:
     ```text
     <STYLE=chopin> <HENLE=7> <KEY=Ab_maj> <METER=3/4>
     <BAR_1_LEAD> [E=0.45] CHORD:Ab | MEL:C5:4 Eb5:4 Ab5:4 </BAR_1_LEAD>
     <BAR_1_SCORE> RH1:C5:4 Eb5:4 Ab5:4 | RH2:Ab4:8 G4:4 | LH:Ab2:2 Eb3:2 C4:2 Eb4:2 C4:2 Eb3:2 </BAR_1_SCORE>
     ```

2. **LoRA SFT + Auxiliary Difficulty Loss (`train_arranger.py`)**
   - Fine-tunes an open symbolic/text backbone (e.g. `NotaGen` or `Qwen/Qwen2.5-3B`) with LoRA (`r=32, alpha=64`) using next-token cross-entropy **plus** an auxiliary Henle-grade classification head to prevent conditioning collapse (following Ramoneda et al., 2025).
   - Supports **Style LoRA Adapters** (~30 MB each) so you can train a dedicated adapter for any new composer or style (e.g., *Debussy*, *Ravel*, *Studio Ghibli*, *Bill Evans*, *Liszt*) and hot-swap it into `python/arranger.py`.

3. **Running on Vertex AI / Cloud GPU**
   ```bash
   pip install torch transformers peft datasets music21 accelerate
   python ml/prepare_dataset.py --input-dir ./ml/data/raw_scores --style chopin --output ./ml/data/chopin.jsonl
   python ml/train_arranger.py --dataset ./ml/data/chopin.jsonl --base-model Qwen/Qwen2.5-3B --output-dir ./ml/checkpoints/chopin-lora
   ```
