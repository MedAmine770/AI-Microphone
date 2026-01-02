"""
AI Noise Suppression Model
Lightweight U-Net style model for real-time audio processing
"""

from .noise_suppressor import NoiseSuppressor, load_model

__all__ = ['NoiseSuppressor', 'load_model']

