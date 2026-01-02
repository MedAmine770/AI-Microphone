"""
Background service for AI Clean Mic
Handles audio pipeline: capture -> process -> virtual mic
"""

import numpy as np
import threading
import time
from typing import Optional
from audio_processing.audio_capture import AudioCapture
from audio_processing.audio_processor import AudioProcessor
from virtual_mic import VirtualMic


class AICleanMicService:
    """
    Main service that orchestrates the audio processing pipeline
    Runs in background with minimal CPU usage
    """
    
    def __init__(self,
                 input_device: Optional[int] = None,
                 sample_rate: int = 16000,
                 target_sample_rate: int = 48000,
                 chunk_size: int = 320,  # 20ms at 16kHz
                 noise_removal: bool = True,
                 voice_enhancement: bool = False,
                 model_path: Optional[str] = None):
        """
        Args:
            input_device: Physical microphone device index
            sample_rate: Input sample rate (Hz)
            target_sample_rate: Output sample rate (Hz)
            chunk_size: Audio chunk size in samples
            noise_removal: Enable noise suppression
            voice_enhancement: Enable voice enhancement
            model_path: Path to trained model checkpoint
        """
        self.input_device = input_device
        self.sample_rate = sample_rate
        self.target_sample_rate = target_sample_rate
        self.chunk_size = chunk_size
        self.noise_removal = noise_removal
        self.voice_enhancement = voice_enhancement
        self.model_path = model_path
        
        # Components
        self.audio_capture: Optional[AudioCapture] = None
        self.audio_processor: Optional[AudioProcessor] = None
        self.virtual_mic: Optional[VirtualMic] = None
        
        # State
        self.is_running = False
        self.stats = {
            'frames_processed': 0,
            'total_latency': 0.0,
            'start_time': None
        }
    
    def _process_audio_chunk(self, audio: np.ndarray):
        """Callback for processing audio chunks from capture"""
        if not self.is_running or self.audio_processor is None:
            return
        
        start_time = time.time()
        
        try:
            # Process audio through AI model
            processed = self.audio_processor.process_chunk(audio)
            
            # Write to virtual microphone (only if it's running and not causing feedback)
            if self.virtual_mic and self.virtual_mic.is_running:
                self.virtual_mic.write_audio(processed)
            # Note: If virtual_mic.is_running is False, audio is processed but not output
            # This prevents feedback loops when BlackHole is not installed
            
            # Update stats
            latency = (time.time() - start_time) * 1000  # ms
            self.stats['frames_processed'] += 1
            self.stats['total_latency'] += latency
            
            # Log stats every 100 frames (~2 seconds)
            if self.stats['frames_processed'] % 100 == 0:
                avg_latency = self.stats['total_latency'] / self.stats['frames_processed']
                print(f"Stats: {self.stats['frames_processed']} frames, "
                      f"avg latency: {avg_latency:.2f}ms")
        
        except Exception as e:
            print(f"Error processing audio chunk: {e}")
    
    def start(self):
        """Start the audio processing service"""
        if self.is_running:
            return
        
        print("Starting AI Clean Mic service...")
        
        try:
            # Initialize audio processor
            self.audio_processor = AudioProcessor(
                model_path=self.model_path,
                sample_rate=self.sample_rate,
                target_sample_rate=self.target_sample_rate,
                chunk_size=self.chunk_size,
                noise_removal=self.noise_removal,
                voice_enhancement=self.voice_enhancement
            )
            
            # Initialize virtual microphone
            self.virtual_mic = VirtualMic(
                sample_rate=self.target_sample_rate,
                channels=1,
                device_name="AI Clean Mic"
            )
            self.virtual_mic.start()
            
            # Initialize audio capture
            self.audio_capture = AudioCapture(
                sample_rate=self.sample_rate,
                chunk_size=self.chunk_size,
                device=self.input_device,
                callback=self._process_audio_chunk
            )
            self.audio_capture.start()
            
            self.is_running = True
            self.stats['start_time'] = time.time()
            print("AI Clean Mic service started successfully")
            
        except Exception as e:
            print(f"Failed to start service: {e}")
            self.stop()
            raise
    
    def stop(self):
        """Stop the audio processing service"""
        if not self.is_running:
            return
        
        print("Stopping AI Clean Mic service...")
        
        self.is_running = False
        
        if self.audio_capture:
            self.audio_capture.stop()
            self.audio_capture = None
        
        if self.virtual_mic:
            self.virtual_mic.stop()
            self.virtual_mic = None
        
        if self.audio_processor:
            self.audio_processor = None
        
        print("AI Clean Mic service stopped")
    
    def set_noise_removal(self, enabled: bool):
        """Toggle noise removal"""
        self.noise_removal = enabled
        if self.audio_processor:
            self.audio_processor.set_noise_removal(enabled)
    
    def set_voice_enhancement(self, enabled: bool):
        """Toggle voice enhancement"""
        self.voice_enhancement = enabled
        if self.audio_processor:
            self.audio_processor.set_voice_enhancement(enabled)
    
    def set_input_device(self, device_index: int):
        """Change input device"""
        was_running = self.is_running
        if was_running:
            self.stop()
        
        self.input_device = device_index
        
        if was_running:
            self.start()
    
    def get_stats(self) -> dict:
        """Get service statistics"""
        stats = self.stats.copy()
        if stats['frames_processed'] > 0:
            stats['avg_latency_ms'] = stats['total_latency'] / stats['frames_processed']
        else:
            stats['avg_latency_ms'] = 0.0
        
        if stats['start_time']:
            stats['uptime_seconds'] = time.time() - stats['start_time']
        else:
            stats['uptime_seconds'] = 0.0
        
        return stats

