# Bridge Card Play Model Training Pipeline

This directory provides an end-to-end machine learning pipeline for training deep neural networks to make expert card-play decisions in Contract Bridge.

---

## 1. Pipeline Architecture

```
PBN Archives (.pbn)
         │
         ▼
[pbn_parser.py]          ──> Parses deals, contracts, and chronological trick plays
         │
         ▼
[state_encoder.py]       ──> Encodes 334-dimensional feature vector + 52-bit legal action mask
         │
         ▼
[dataset_generator.py]   ──> Generates compressed tensors (states, masks, actions) into .npz
         │
         ▼
[train_baseline.py]      ──> Trains PyTorch Residual Masked Policy Network
         │
         ├──> bridge_policy.pt   (PyTorch weights)
         └──> bridge_policy.onnx (ONNX model for <1ms inference in Node.js / Python)
```

---

## 2. Where to Download Bridge Datasets

The world's largest open source of expert human bridge card plays is the **Bridge Base Online (BBO) Vugraph Archive**:
- **BBO Vugraph Archive**: [https://www.bridgebase.com/vugraph_archives/vugraph_archives.php](https://www.bridgebase.com/vugraph_archives/vugraph_archives.php)
  - Contains over 25 years of world championship, ACBL, and European bridge tournament matches in `.pbn` and `.lin` format.
- **Great Bridge Links PBN Collections**: [https://greatbridgelinks.com/](https://greatbridgelinks.com/)
- **Richard Pavlicek Bridge Library**: Offers extensive problem sets and analyzed deals.

Download any collection of `.pbn` files and place them in a folder (e.g., `pbn_archive/`).

---

## 3. Quick Start

### Step 1: Environment Setup
A dedicated virtual environment can be created:
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install numpy torch
```

### Step 2: Extract Training Tensors
Run the parser on the included sample dataset or your downloaded PBN archive:
```bash
# On sample data
python dataset_generator.py --input sample_data.pbn --output sample_dataset.npz

# On a folder of downloaded PBN files
python dataset_generator.py --input_dir ./pbn_archive --output bbo_dataset.npz
```

The generator will:
1. Replay each game trick by trick.
2. Validate that each play follows the rules (following suit).
3. Extract:
   - `states`: `(N, 334)` float32 array
   - `masks`: `(N, 52)` float32 binary array
   - `actions`: `(N,)` int64 array representing the card played ($0 \dots 51$)

### Step 3: Train the Neural Network
Train the masked policy network:
```bash
python train_baseline.py --data sample_dataset.npz --epochs 25 --export_onnx bridge_policy.onnx
```

### Step 4 (Optional): Convert Existing `.pt` Checkpoint to ONNX
If you already trained a model and have `bridge_policy.pt`:
```bash
python convert_pt_to_onnx.py --input bridge_policy.pt --output bridge_policy.onnx
```
This automatically verifies the exported ONNX model and bundles all weights into a self-contained 2.2MB `.onnx` file ready for inference.

---

## 4. State Vector Representation (334 Floats)

Each decision point is represented by a 334-dimensional feature vector:

| Features | Dimensions | Description |
| :--- | :--- | :--- |
| **Player Hand** | 52 | Binary one-hot of cards currently in player's hand. |
| **Dummy Hand** | 52 | Binary one-hot of cards in dummy. Zeroed on opening lead before dummy is revealed. |
| **Trick Play 1** | 52 | Card led to current trick (zeroed if current player is leader). |
| **Trick Play 2** | 52 | Second card played to current trick. |
| **Trick Play 3** | 52 | Third card played to current trick. |
| **Past Cards Played** | 52 | All cards played in prior completed tricks. |
| **Tricks Won** | 2 | Normalized trick count: `our_tricks / 13.0` and `their_tricks / 13.0`. |
| **Trick Progress** | 1 | `(trick_number - 1) / 12.0` ($0.0 \dots 1.0$). |
| **Position in Trick** | 4 | One-hot: Leader, 2nd hand, 3rd hand, 4th hand. |
| **Trump Suit** | 5 | One-hot: $\clubsuit, \diamondsuit, \heartsuit, \spadesuit, \text{NT}$. |
| **Contract Level** | 1 | Normalized contract level: `level / 7.0`. |
| **Doubled State** | 3 | One-hot: Undoubled, Doubled, Redoubled. |
| **Vulnerability** | 2 | `[our_vulnerable, their_vulnerable]`. |
| **Declarer Relation**| 4 | One-hot: Declarer, Dummy, Left-Hand Opponent (LHO), Right-Hand Opponent (RHO). |

### Card Index Mapping ($0 \dots 51$)
$$\text{Index} = \text{Suit} \times 13 + (\text{Rank} - 2)$$
- $\clubsuit 2 = 0 \dots \clubsuit\text{A} = 12$
- $\diamondsuit 2 = 13 \dots \diamondsuit\text{A} = 25$
- $\heartsuit 2 = 26 \dots \heartsuit\text{A} = 38$
- $\spadesuit 2 = 39 \dots \spadesuit\text{A} = 51$

---

## 5. Inference & Serving

Because `train_baseline.py` outputs a standard ONNX model (`bridge_policy.onnx`), you can run inference in:

### A. Node.js (directly in `server/ai.js`)
Install the lightweight ONNX runtime:
```bash
npm install onnxruntime-node
```
Inference executes in under 1 millisecond per card without needing a Python process.

### B. Python Server (in `server/bidding_system/service.py`)
Run inference with `onnxruntime` or PyTorch:
```python
import onnxruntime as ort
session = ort.InferenceSession("bridge_policy.onnx")
outputs = session.run(["logits"], {"state": state_tensor, "legal_mask": mask_tensor})
best_card_idx = np.argmax(outputs[0])
```
