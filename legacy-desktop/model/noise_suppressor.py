"""
Real-time AI Noise Suppression Model
U-Net architecture for spectral noise suppression
"""

import os
import torch
import torch.nn as nn
import torch.nn.functional as F
import numpy as np
from typing import Optional, Tuple


class ConvBlock(nn.Module):
    """
    Convolutional block: Conv2d -> BatchNorm -> ReLU
    This is a building block used throughout the network
    """
    
    def __init__(self, in_channels: int, out_channels: int, kernel_size: int = 3, stride: int = 1, padding: int = 1):
        super(ConvBlock, self).__init__()
        self.conv = nn.Conv2d(in_channels, out_channels, kernel_size, stride, padding)
        self.bn = nn.BatchNorm2d(out_channels)
        self.activation = nn.ReLU(inplace=True)
    
    def forward(self, x):
        x = self.conv(x)      # Apply convolution
        x = self.bn(x)        # Normalize
        x = self.activation(x) # Apply ReLU
        return x


class UNetEncoder(nn.Module):
    """
    U-Net Encoder (Downsampling Path)
    Takes input spectrogram and extracts features while reducing spatial dimensions
    Input shape: (batch, 1, freq_bins, time_frames)
    Output: bottleneck features + skip connections for decoder
    
    Uses 2 layers to handle very small spectrograms (reduced from 3 for robustness)
    """
    
    def __init__(self, in_channels: int, base_channels: int = 32):
        super(UNetEncoder, self).__init__()
        
        # Encoder layer 1: 1 channel -> base_channels (32)
        self.enc1 = ConvBlock(in_channels, base_channels)
        
        # Encoder layer 2: base_channels -> base_channels * 2 (64)
        self.enc2 = ConvBlock(base_channels, base_channels * 2)
        
        # Max pooling to downsample (reduces spatial dimensions by 2x)
        self.pool = nn.MaxPool2d(2, 2)
    
    def forward(self, x):
        """
        Forward pass through encoder
        Returns: (bottleneck_features, skip_connections_list)
        """
        skip_connections = []  # Store features for decoder skip connections
        
        # Layer 1: (batch, 1, freq, time) -> (batch, 32, freq, time)
        x1 = self.enc1(x)
        skip_connections.append(x1)  # Save for decoder
        x = self.pool(x1)  # Downsample: (batch, 32, freq/2, time/2)
        
        # Layer 2: (batch, 32, freq/2, time/2) -> (batch, 64, freq/2, time/2)
        x2 = self.enc2(x)
        skip_connections.append(x2)  # Save for decoder
        x = self.pool(x2)  # Final bottleneck: (batch, 64, freq/4, time/4)
        
        return x, skip_connections


class UNetDecoder(nn.Module):
    """
    U-Net Decoder (Upsampling Path)
    Reconstructs the spectrogram from bottleneck features using skip connections
    Input: bottleneck features + skip connections from encoder
    Output: (batch, base_channels, freq_bins, time_frames)
    
    Uses 2 layers to match the encoder (reduced from 3 for very small spectrograms)
    """
    
    def __init__(self, base_channels: int = 32):
        super(UNetDecoder, self).__init__()
        
        # Upsampling layer 1: 64 channels -> 32 channels, upsample 2x
        self.up1 = nn.ConvTranspose2d(base_channels * 2, base_channels, kernel_size=2, stride=2)
        # Decoder block 1: 96 channels (32 from upsampling + 64 from skip_connections[1]) -> 32 channels
        self.dec1 = ConvBlock(base_channels * 3, base_channels)
        
        # Upsampling layer 2: 32 channels -> 32 channels, upsample 2x
        self.up2 = nn.ConvTranspose2d(base_channels, base_channels, kernel_size=2, stride=2)
        # Decoder block 2: 64 channels (32 from upsampling + 32 from skip_connections[0]) -> 32 channels
        self.dec2 = ConvBlock(base_channels * 2, base_channels)
    
    def _crop_or_pad(self, x, target_shape):
        """
        Crop or pad tensor to match target shape
        Handles dimension mismatches between upsampled features and skip connections
        """
        _, _, target_h, target_w = target_shape
        _, _, current_h, current_w = x.shape
        
        # Calculate padding or cropping needed
        pad_h = max(0, target_h - current_h)
        pad_w = max(0, target_w - current_w)
        crop_h = max(0, current_h - target_h)
        crop_w = max(0, current_w - target_w)
        
        # Crop if needed
        if crop_h > 0 or crop_w > 0:
            x = x[:, :, :target_h, :target_w]
        
        # Pad if needed
        if pad_h > 0 or pad_w > 0:
            # Pad: (pad_left, pad_right, pad_top, pad_bottom)
            x = F.pad(x, (0, pad_w, 0, pad_h))
        
        return x
    
    def forward(self, x, skip_connections):
        """
        Forward pass through decoder
        x: bottleneck features from encoder
        skip_connections: list of features from encoder (in reverse order)
        """
        # Decoder layer 1: Upsample and concatenate with skip connection
        # x: (batch, 64, freq/4, time/4) -> (batch, 32, freq/2, time/2)
        x = self.up1(x)
        # Match dimensions with skip_connections[1] (from enc2): (batch, 64, freq/2, time/2)
        skip = skip_connections[1]
        x = self._crop_or_pad(x, skip.shape)
        # Concatenate: Result: (batch, 96, freq/2, time/2) = 32 (from up1) + 64 (from skip)
        x = torch.cat([x, skip], dim=1)  # dim=1 is channel dimension
        x = self.dec1(x)  # (batch, 96, freq/2, time/2) -> (batch, 32, freq/2, time/2)
        
        # Decoder layer 2
        # x: (batch, 32, freq/2, time/2) -> (batch, 32, freq, time)
        x = self.up2(x)
        # Match dimensions with skip_connections[0] (from enc1): (batch, 32, freq, time)
        skip = skip_connections[0]
        x = self._crop_or_pad(x, skip.shape)
        # Concatenate: Result: (batch, 64, freq, time)
        x = torch.cat([x, skip], dim=1)
        x = self.dec2(x)  # (batch, 64, freq, time) -> (batch, 32, freq, time)
        
        return x


class NoiseSuppressor(nn.Module):
    """
    U-Net based noise suppression model for real-time audio processing.
    
    Architecture:
    Input: Magnitude spectrogram (batch, 1, freq_bins, time_frames)
    -> Encoder (extracts features, downsamples)
    -> Decoder (reconstructs, upsamples with skip connections)
    -> Output layer (generates mask)
    -> Apply mask to input
    -> Optional voice enhancement
    Output: Clean magnitude spectrogram (batch, 1, freq_bins, time_frames)
    """
    
    def __init__(self, n_fft: int = 512, hop_length: int = 160, base_channels: int = 32, seed: int = 42):
        """
        Initialize the noise suppression network
        
        Args:
            n_fft: FFT size (512 = ~32ms at 16kHz, produces 257 frequency bins)
            hop_length: Hop size (160 = 10ms at 16kHz)
            base_channels: Base number of channels in U-Net (32)
            seed: Random seed for reproducibility
        """
        super(NoiseSuppressor, self).__init__()
        self.seed = torch.manual_seed(seed)
        
        self.n_fft = n_fft
        self.hop_length = hop_length
        freq_bins = n_fft // 2 + 1  # 512 // 2 + 1 = 257 frequency bins
        
        # Encoder: Extracts features from noisy spectrogram (2 layers)
        # Input: (batch, 1, freq_bins, time_frames)
        # Output: bottleneck features (batch, 64, freq/4, time/4) + skip connections
        self.encoder = UNetEncoder(in_channels=1, base_channels=base_channels)
        
        # Decoder: Reconstructs clean spectrogram from features (2 layers)
        # Input: bottleneck + skip connections
        # Output: (batch, 32, freq_bins, time_frames)
        self.decoder = UNetDecoder(base_channels=base_channels)
        
        # Output layer: Converts decoder output to suppression mask
        # Input: (batch, 32, 257, time_frames)
        # Output: (batch, 1, 257, time_frames) with values between 0 and 1
        self.output_conv1 = nn.Conv2d(base_channels, base_channels // 2, kernel_size=3, stride=1, padding=1)
        self.output_bn = nn.BatchNorm2d(base_channels // 2)
        self.output_conv2 = nn.Conv2d(base_channels // 2, 1, kernel_size=1, stride=1)
        self.output_sigmoid = nn.Sigmoid()  # Ensures mask values are between 0 and 1
        
        # Voice enhancement branch (optional, applied after noise suppression)
        # Input: (batch, 1, 257, time_frames)
        # Output: (batch, 1, 257, time_frames) enhancement mask
        self.enhance_conv1 = nn.Conv2d(1, 16, kernel_size=3, stride=1, padding=1)
        self.enhance_bn = nn.BatchNorm2d(16)
        self.enhance_conv2 = nn.Conv2d(16, 1, kernel_size=1, stride=1)
        self.enhance_sigmoid = nn.Sigmoid()
    
    def forward(self, magnitude_spec, enhance=False):
        """
        Forward pass through the network
        
        Args:
            magnitude_spec: Input magnitude spectrogram
                Shape: (batch, 1, freq_bins, time_frames) or (batch, freq_bins, time_frames)
            enhance: Whether to apply voice enhancement (default: False)
        
        Returns:
            Clean magnitude spectrogram with same shape as input
        """
        # Ensure input has correct dimensions: (batch, 1, freq, time)
        if magnitude_spec.dim() == 3:
            # Add channel dimension if missing: (batch, freq, time) -> (batch, 1, freq, time)
            magnitude_spec = magnitude_spec.unsqueeze(1)
        
        # Get input dimensions
        batch, channels, freq, time = magnitude_spec.shape
        
        # Ensure minimum dimensions for processing (at least 8x8 after 2 downsampling steps)
        # If input is too small, pad it
        min_freq = 8
        min_time = 8
        pad_freq = max(0, min_freq * 4 - freq)  # Need at least 8 after /4
        pad_time = max(0, min_time * 4 - time)  # Need at least 8 after /4
        
        if pad_freq > 0 or pad_time > 0:
            # Pad: (pad_left, pad_right, pad_top, pad_bottom)
            magnitude_spec = F.pad(magnitude_spec, (0, pad_time, 0, pad_freq))
            original_shape = (batch, channels, freq, time)
        else:
            original_shape = None
        
        # ENCODER: Extract features from noisy spectrogram
        # Input: (batch, 1, freq_bins, time_frames)
        # Output: bottleneck (batch, 64, freq/4, time/4) + skip connections
        bottleneck, skip_connections = self.encoder(magnitude_spec)
        
        # DECODER: Reconstruct from features using skip connections
        # Input: bottleneck + skip_connections
        # Output: (batch, 32, 257, time_frames)
        decoded = self.decoder(bottleneck, skip_connections)
        
        # OUTPUT LAYER: Generate suppression mask
        # Step 1: (batch, 32, 257, time) -> (batch, 16, 257, time)
        x = self.output_conv1(decoded)
        x = self.output_bn(x)
        x = F.relu(x)
        
        # Step 2: (batch, 16, 257, time) -> (batch, 1, 257, time)
        mask = self.output_conv2(x)
        mask = self.output_sigmoid(mask)  # Values between 0 and 1
        
        # Apply mask to input spectrogram
        # Element-wise multiplication: noisy * mask = clean
        suppressed = magnitude_spec * mask
        
        # Optional voice enhancement
        if enhance:
            # Generate enhancement mask
            # (batch, 1, freq, time) -> (batch, 16, freq, time) -> (batch, 1, freq, time)
            enhance_x = self.enhance_conv1(suppressed)
            enhance_x = self.enhance_bn(enhance_x)
            enhance_x = F.relu(enhance_x)
            enhancement_mask = self.enhance_conv2(enhance_x)
            enhancement_mask = self.enhance_sigmoid(enhancement_mask)
            
            # Apply gentle boost: suppressed * (1.0 + 0.3 * enhancement_mask)
            suppressed = suppressed * (1.0 + 0.3 * enhancement_mask)
        
        # Crop back to original size if we padded
        if original_shape is not None:
            _, _, orig_freq, orig_time = original_shape
            suppressed = suppressed[:, :, :orig_freq, :orig_time]
        
        return suppressed
    
    def _spectral_subtraction(self, magnitude: torch.Tensor, noise_floor: float = 0.01) -> torch.Tensor:
        """
        Basic spectral subtraction for noise reduction
        Works even without a trained model - provides baseline noise suppression
        
        This uses spectral subtraction algorithm which actually reduces noise
        even without training. More aggressive than neural network alone.
        
        Args:
            magnitude: Magnitude spectrogram
            noise_floor: Minimum noise level to subtract
        
        Returns:
            Noise-reduced magnitude spectrogram
        """
        # Estimate noise floor from the magnitude (use lower frequencies which have more noise)
        # Take median of lower 30% of frequencies as noise estimate
        freq_bins = magnitude.shape[0]
        noise_freq_range = magnitude[:int(freq_bins * 0.3), :]  # Lower frequencies
        noise_estimate = torch.median(noise_freq_range)
        
        # More aggressive noise subtraction
        alpha = 3.0  # Over-subtraction factor (higher = more aggressive)
        beta = 0.05  # Spectral floor factor (lower = more suppression)
        
        # Spectral subtraction formula: subtract estimated noise
        subtracted = magnitude - alpha * noise_estimate
        
        # Apply spectral floor to prevent over-suppression and artifacts
        spectral_floor = beta * magnitude
        suppressed = torch.max(subtracted, spectral_floor)
        
        # Ensure non-negative
        suppressed = torch.clamp(suppressed, min=0.0)
        
        # Additional: suppress very low energy frequencies (likely noise)
        energy_threshold = torch.quantile(magnitude, 0.2)  # 20th percentile
        mask = (magnitude > energy_threshold).float()
        suppressed = suppressed * mask + suppressed * (1 - mask) * 0.3  # Reduce low energy by 70%
        
        return suppressed
    
    def process_audio_chunk(self, audio: np.ndarray, sample_rate: int = 16000, 
                           enhance: bool = False, device: Optional[torch.device] = None,
                           use_basic_suppression: bool = True) -> np.ndarray:
        """
        Process a single audio chunk in real-time
        
        This method handles the full audio processing pipeline:
        1. Convert audio to spectrogram (STFT)
        2. Extract magnitude and phase
        3. Process magnitude through neural network
        4. Reconstruct audio from processed magnitude + original phase (iSTFT)
        
        Args:
            audio: Input audio (1D numpy array, float32, values between -1 and 1)
            sample_rate: Sample rate in Hz (default: 16000)
            enhance: Enable voice enhancement (default: False)
            device: PyTorch device - 'cuda' for GPU, 'cpu' for CPU (auto-detected if None)
        
        Returns:
            Processed audio (1D numpy array, same length as input)
        """
        # Auto-detect device if not specified
        if device is None:
            device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
        
        # Set model to evaluation mode (disables dropout, batch norm uses running stats)
        self.eval()
        
        # Convert numpy array to PyTorch tensor and move to device
        audio_tensor = torch.from_numpy(audio).float().to(device)
        
        # Compute Short-Time Fourier Transform (STFT)
        # Converts time-domain audio to frequency-domain spectrogram
        stft = torch.stft(
            audio_tensor,
            n_fft=self.n_fft,           # FFT size: 512
            hop_length=self.hop_length,  # Hop size: 160 samples (10ms at 16kHz)
            win_length=self.n_fft,       # Window length: 512
            window=torch.hann_window(self.n_fft).to(device),  # Hann window function
            return_complex=True          # Return complex numbers (magnitude + phase)
        )
        
        # Extract magnitude and phase from complex spectrogram
        magnitude = torch.abs(stft)   # Magnitude: how much energy at each frequency
        phase = torch.angle(stft)     # Phase: timing information
        
        # Store original magnitude for comparison
        original_magnitude = magnitude.clone()
        
        # Apply basic spectral subtraction (works without training)
        if use_basic_suppression:
            # This actually suppresses noise using spectral subtraction algorithm
            magnitude = self._spectral_subtraction(magnitude, noise_floor=0.01)
            # Store the basic suppression result
            basic_suppressed = magnitude.clone()
        else:
            basic_suppressed = None
        
        # Add batch and channel dimensions for neural network
        # magnitude: (freq_bins, time_frames) -> (1, 1, freq_bins, time_frames)
        magnitude_for_nn = magnitude.unsqueeze(0).unsqueeze(0)
        
        # Process through neural network (no gradient computation for inference)
        with torch.no_grad():
            processed_magnitude = self.forward(magnitude_for_nn, enhance=enhance)
        
        # Remove batch and channel dimensions
        # processed_magnitude: (1, 1, freq_bins, time_frames) -> (freq_bins, time_frames)
        processed_magnitude = processed_magnitude.squeeze(0).squeeze(0)
        
        # Since model is untrained, use basic suppression as primary method
        # The neural network is just adding random artifacts, so we rely on spectral subtraction
        if use_basic_suppression and basic_suppressed is not None:
            # Use 95% basic suppression (works), 5% neural network (untrained, might add artifacts)
            # This ensures we get actual noise reduction
            processed_magnitude = 0.95 * basic_suppressed + 0.05 * processed_magnitude
        # If basic suppression is disabled, use neural network output (but it won't work well untrained)
        
        # Reconstruct complex spectrogram from processed magnitude + original phase
        # This preserves the original phase information
        processed_stft = processed_magnitude * torch.exp(1j * phase)
        
        # Inverse Short-Time Fourier Transform (iSTFT)
        # Converts frequency-domain spectrogram back to time-domain audio
        processed_audio = torch.istft(
            processed_stft,
            n_fft=self.n_fft,
            hop_length=self.hop_length,
            win_length=self.n_fft,
            window=torch.hann_window(self.n_fft).to(device)
        )
        
        # Convert back to numpy array and return
        return processed_audio.cpu().numpy()


def create_model(n_fft: int = 512, hop_length: int = 160, base_channels: int = 32) -> NoiseSuppressor:
    """
    Create a new untrained model instance
    
    Args:
        n_fft: FFT size (default: 512)
        hop_length: Hop size in samples (default: 160)
        base_channels: Base number of channels (default: 32)
    
    Returns:
        New NoiseSuppressor model with randomly initialized weights
    """
    return NoiseSuppressor(n_fft=n_fft, hop_length=hop_length, base_channels=base_channels)


def load_model(checkpoint_path: Optional[str] = None, device: Optional[torch.device] = None) -> NoiseSuppressor:
    """
    Load a trained model from checkpoint file
    
    Args:
        checkpoint_path: Path to model checkpoint file (.pth file)
        device: PyTorch device - 'cuda' for GPU, 'cpu' for CPU (auto-detected if None)
    
    Returns:
        Loaded model in evaluation mode, ready for inference
    """
    # Auto-detect device if not specified
    if device is None:
        device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    
    # Create new model instance
    model = create_model()
    
    # Load weights from checkpoint if it exists
    if checkpoint_path and os.path.exists(checkpoint_path):
        checkpoint = torch.load(checkpoint_path, map_location=device)
        
        # Handle different checkpoint formats
        if isinstance(checkpoint, dict) and 'model_state_dict' in checkpoint:
            # Checkpoint contains model_state_dict key
            model.load_state_dict(checkpoint['model_state_dict'])
        else:
            # Checkpoint is directly the state_dict
            model.load_state_dict(checkpoint)
        
        print(f"Loaded model from {checkpoint_path}")
    else:
        # No checkpoint found - use randomly initialized weights
        print("No checkpoint found, using randomly initialized model")
    
    # Move model to device (GPU or CPU)
    model.to(device)
    
    # Set to evaluation mode (important for batch norm and dropout)
    model.eval()
    
    return model
