"""
Audio capture and processing modules
Platform-specific implementations for macOS and Windows
"""

from .audio_capture import AudioCapture
from .audio_processor import AudioProcessor

__all__ = ['AudioCapture', 'AudioProcessor']

