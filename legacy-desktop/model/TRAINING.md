# Model Training Guide

This guide explains how to train the noise suppression model for AI Clean Mic.

## Dataset Preparation

### Required Data

1. **Clean Speech**: High-quality voice recordings without background noise
2. **Noisy Speech**: Same speech with added background noise
3. **Noise Samples**: Various types of background noise (office, street, fan, etc.)

### Data Format

- Sample rate: 16 kHz (mono)
- Format: WAV files (16-bit or 32-bit float)
- Duration: 1-10 seconds per clip
- Total duration: 10+ hours recommended

### Dataset Structure

```
dataset/
├── clean/
│   ├── speech_001.wav
│   ├── speech_002.wav
│   └── ...
├── noisy/
│   ├── speech_001.wav
│   ├── speech_002.wav
│   └── ...
└── noise/
    ├── office_noise.wav
    ├── street_noise.wav
    └── ...
```

## Training Script

Create a training script (`train.py`) with the following structure:

```python
import torch
import torch.nn as nn
import torch.optim as optim
from torch.utils.data import DataLoader
from model.noise_suppressor import NoiseSuppressor, create_model

# 1. Load dataset
# 2. Create data loaders
# 3. Initialize model
# 4. Define loss function (e.g., MSE on magnitude spectrogram)
# 5. Train for multiple epochs
# 6. Save checkpoint
```

### Loss Function

Recommended loss functions:
- **MSE Loss**: Mean squared error on magnitude spectrogram
- **SI-SNR Loss**: Scale-invariant signal-to-noise ratio
- **Multi-scale Loss**: Combination of time and frequency domain losses

### Training Parameters

- **Batch size**: 8-16 (depending on GPU memory)
- **Learning rate**: 1e-4 to 1e-3
- **Epochs**: 50-100
- **Optimizer**: Adam or AdamW
- **Scheduler**: ReduceLROnPlateau or CosineAnnealingLR

## Example Training Loop

```python
model = create_model()
optimizer = optim.Adam(model.parameters(), lr=1e-4)
criterion = nn.MSELoss()

for epoch in range(num_epochs):
    model.train()
    for batch in train_loader:
        clean_audio, noisy_audio = batch
        
        # Forward pass
        clean_spec = compute_stft(clean_audio)
        noisy_spec = compute_stft(noisy_audio)
        
        predicted_spec = model(noisy_spec)
        loss = criterion(predicted_spec, clean_spec)
        
        # Backward pass
        optimizer.zero_grad()
        loss.backward()
        optimizer.step()
    
    # Validation
    model.eval()
    # ... validation code ...
    
    # Save checkpoint
    if epoch % 10 == 0:
        torch.save({
            'epoch': epoch,
            'model_state_dict': model.state_dict(),
            'optimizer_state_dict': optimizer.state_dict(),
            'loss': loss,
        }, f'checkpoint_epoch_{epoch}.pth')
```

## Evaluation

After training, evaluate the model on a test set:

1. Compute objective metrics:
   - PESQ (Perceptual Evaluation of Speech Quality)
   - STOI (Short-Time Objective Intelligibility)
   - SI-SNR (Scale-Invariant Signal-to-Noise Ratio)

2. Subjective evaluation:
   - Listen to processed audio samples
   - Compare with original noisy audio

## Model Optimization

For real-time deployment:

1. **Quantization**: Convert to INT8 for faster inference
2. **Pruning**: Remove unnecessary model weights
3. **Knowledge Distillation**: Train a smaller student model
4. **ONNX Export**: Convert to ONNX for optimized inference

## Pre-trained Models

If you have access to pre-trained models, place them in the `model/` directory:

- `model.pth`: Main model checkpoint
- `model_quantized.pth`: Quantized version for faster inference

## References

- RNNoise: https://github.com/xiph/rnnoise
- Deep Noise Suppression: https://github.com/microsoft/DNS-Challenge
- PercepNet: https://github.com/henryuxie/PercepNet

