"""
Real-time audio processing pipeline
Handles preprocessing, AI inference, and postprocessing
"""

import numpy as np
import torch
from typing import Optional, Callable
from model.noise_suppressor import NoiseSuppressor, load_model


class AudioProcessor:
    """
    Real-time audio processing with AI noise suppression
    Processes audio chunks in 20-50ms frames
    """
    
    def __init__(self,
                 model: Optional[NoiseSuppressor] = None,
                 model_path: Optional[str] = None,
                 sample_rate: int = 16000,
                 target_sample_rate: int = 48000,
                 chunk_size: int = 320,
                 noise_removal: bool = True,
                 voice_enhancement: bool = False,
                 device: Optional[torch.device] = None,
                 output_callback: Optional[Callable] = None):
        """
        Args:
            model: Pre-loaded NoiseSuppressor model
            model_path: Path to model checkpoint
            sample_rate: Input sample rate (Hz)
            target_sample_rate: Output sample rate (Hz) - for upscaling
            chunk_size: Audio chunk size in samples
            noise_removal: Enable noise suppression
            voice_enhancement: Enable voice enhancement
            device: PyTorch device (auto-detected if None)
            output_callback: Callback for processed audio
        """
        self.sample_rate = sample_rate
        self.target_sample_rate = target_sample_rate
        self.chunk_size = chunk_size
        self.noise_removal = noise_removal
        self.voice_enhancement = voice_enhancement
        self.output_callback = output_callback
        
        # Setup device
        if device is None:
            self.device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
        else:
            self.device = device
        
        print(f"Using device: {self.device}")
        
        # Load model
        if model is not None:
            self.model = model.to(self.device)
        elif model_path:
            self.model = load_model(model_path, self.device)
        else:
            # Create default model
            from model.noise_suppressor import create_model
            self.model = create_model().to(self.device)
            print("Using randomly initialized model (no checkpoint provided)")
        
        self.model.eval()
        
        # Buffer for overlapping frames (reduces artifacts)
        self.buffer = np.zeros(self.chunk_size * 2, dtype=np.float32)
        self.buffer_pos = 0
        
        # Resampling for upscaling
        self.needs_resample = (target_sample_rate != sample_rate)
        if self.needs_resample:
            from scipy import signal
            self.resample_factor = target_sample_rate / sample_rate
            self.resample_filter = signal.resample_poly
    
    def process_chunk(self, audio: np.ndarray) -> np.ndarray:
        """
        Process a single audio chunk
        
        Args:
            audio: Input audio chunk (1D numpy array, float32)
        
        Returns:
            Processed audio chunk
        """
        if not self.noise_removal and not self.voice_enhancement:
            # Passthrough mode
            processed = audio.copy()
        else:
            # Apply AI processing with basic spectral subtraction enabled
            # This provides actual noise suppression even without trained model
            processed = self.model.process_audio_chunk(
                audio,
                sample_rate=self.sample_rate,
                enhance=self.voice_enhancement,
                device=self.device,
                use_basic_suppression=True  # Enable basic noise suppression
            )
        
        # Upscale if needed (16kHz -> 48kHz)
        if self.needs_resample:
            processed = self.resample_filter(processed, int(self.resample_factor * 100), 100)
        
        # Normalize to prevent clipping
        max_val = np.abs(processed).max()
        if max_val > 0.95:
            processed = processed * (0.95 / max_val)
        
        return processed.astype(np.float32)
    
    def set_noise_removal(self, enabled: bool):
        """Toggle noise removal"""
        self.noise_removal = enabled
    
    def set_voice_enhancement(self, enabled: bool):
        """Toggle voice enhancement"""
        self.voice_enhancement = enabled
    
    def update_settings(self, noise_removal: Optional[bool] = None, 
                       voice_enhancement: Optional[bool] = None):
        """Update processing settings"""
        if noise_removal is not None:
            self.noise_removal = noise_removal
        if voice_enhancement is not None:
            self.voice_enhancement = voice_enhancement

