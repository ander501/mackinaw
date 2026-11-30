"""
convert_pt_to_onnx.py - Converts a trained bridge_policy.pt checkpoint into a self-contained ONNX model.

Usage:
    python convert_pt_to_onnx.py --input bridge_policy.pt --output bridge_policy.onnx
"""

import os
import sys
import argparse
import torch
import torch.nn as nn
import torch.nn.functional as F

class BridgePolicyNet(nn.Module):
    def __init__(self, input_dim: int = 334):
        super().__init__()
        self.fc1 = nn.Linear(input_dim, 512)
        self.ln1 = nn.LayerNorm(512)
        self.drop1 = nn.Dropout(0.1)
        
        # Residual block
        self.res_fc = nn.Linear(512, 512)
        self.res_ln = nn.LayerNorm(512)
        
        self.fc2 = nn.Linear(512, 256)
        self.ln2 = nn.LayerNorm(256)
        
        self.head = nn.Linear(256, 52)
        
    def forward(self, state, legal_mask):
        x = F.relu(self.ln1(self.fc1(state)))
        x = self.drop1(x)
        
        # Residual step
        res = F.relu(self.res_ln(self.res_fc(x)))
        x = x + res
        
        x = F.relu(self.ln2(self.fc2(x)))
        logits = self.head(x)
        
        # Action masking
        masked_logits = logits.masked_fill(legal_mask < 0.5, -1e9)
        return masked_logits

def convert_checkpoint_to_onnx(
    pt_path: str = "bridge_policy.pt",
    onnx_path: str = "bridge_policy.onnx",
    input_dim: int = 334
):
    if not os.path.exists(pt_path):
        print(f"[Error] Checkpoint {pt_path} does not exist.")
        sys.exit(1)
        
    print(f"Loading checkpoint from {pt_path}...")
    state_dict = torch.load(pt_path, map_location="cpu")
    
    # Automatically infer input dimension from fc1 weight if not specified
    if "fc1.weight" in state_dict:
        inferred_dim = state_dict["fc1.weight"].shape[1]
        if inferred_dim != input_dim:
            print(f"Detected input dimension: {inferred_dim} (overriding default {input_dim})")
            input_dim = inferred_dim

    model = BridgePolicyNet(input_dim=input_dim)
    model.load_state_dict(state_dict)
    model.eval()

    dummy_state = torch.randn(1, input_dim)
    dummy_mask = torch.ones(1, 52)

    print(f"Exporting to ONNX: {onnx_path}...")
    # Export as a self-contained single file with dynamic batch size
    torch.onnx.export(
        model,
        (dummy_state, dummy_mask),
        onnx_path,
        input_names=["state", "legal_mask"],
        output_names=["logits"],
        dynamic_axes={
            "state": {0: "batch_size"},
            "legal_mask": {0: "batch_size"},
            "logits": {0: "batch_size"}
        },
        opset_version=17,
        dynamo=False
    )
    
    try:
        import onnx
        onnx_model = onnx.load(onnx_path)
        onnx.checker.check_model(onnx_model)
        file_size_mb = os.path.getsize(onnx_path) / (1024 * 1024)
        print(f"SUCCESS: Exported and verified {onnx_path} ({file_size_mb:.2f} MB)")
    except ImportError:
        print(f"SUCCESS: Exported {onnx_path}. (Install 'onnx' to verify model structure)")

def main():
    parser = argparse.ArgumentParser(description="Convert bridge_policy.pt to self-contained ONNX")
    parser.add_argument("--input", "-i", type=str, default="bridge_policy.pt", help="Path to input .pt checkpoint")
    parser.add_argument("--output", "-o", type=str, default="bridge_policy.onnx", help="Path to output .onnx model")
    parser.add_argument("--input_dim", "-d", type=int, default=334, help="Feature dimension (default 334)")
    args = parser.parse_args()

    convert_checkpoint_to_onnx(
        pt_path=args.input,
        onnx_path=args.output,
        input_dim=args.input_dim
    )

if __name__ == "__main__":
    main()
