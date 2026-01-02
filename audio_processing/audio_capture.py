"""
Audio capture module for real-time microphone input
Supports both macOS and Windows
"""

import numpy as np
import sounddevice as sd
from typing import Optional, Callable
import platform
import queue
import threading


class AudioCapture:
    """
    Real-time audio capture from physical microphone
    Handles platform-specific audio APIs
    """
    
    def __init__(self, 
                 sample_rate: int = 16000,
                 chunk_size: int = 320,  # 20ms at 16kHz
                 device: Optional[int] = None,
                 callback: Optional[Callable] = None):
        """
        Args:
            sample_rate: Audio sample rate (Hz)
            chunk_size: Frames per chunk (20ms = 320 samples at 16kHz)
            device: Audio device index (None = default)
            callback: Function to call with each audio chunk
        """
        self.sample_rate = sample_rate
        self.chunk_size = chunk_size
        self.device = device
        self.callback = callback
        self.is_running = False
        self.stream = None
        self.audio_queue = queue.Queue(maxsize=10)
        self.capture_thread = None
        
    def list_devices(self) -> list:
        """List available audio input devices"""
        devices = sd.query_devices()
        input_devices = []
        for i, device in enumerate(devices):
            if device['max_input_channels'] > 0:
                input_devices.append({
                    'index': i,
                    'name': device['name'],
                    'channels': device['max_input_channels'],
                    'sample_rate': device['default_samplerate']
                })
        return input_devices
    
    def _audio_callback(self, indata: np.ndarray, frames: int, time_info, status):
        """Internal callback for sounddevice stream"""
        if status:
            print(f"Audio callback status: {status}")
        
        # Convert to mono if stereo
        if indata.shape[1] > 1:
            audio = np.mean(indata, axis=1)
        else:
            audio = indata[:, 0]
        
        # Ensure float32 and normalize
        audio = audio.astype(np.float32)
        
        # Add to queue
        try:
            self.audio_queue.put_nowait(audio)
        except queue.Full:
            # Drop oldest frame if queue is full
            try:
                self.audio_queue.get_nowait()
                self.audio_queue.put_nowait(audio)
            except queue.Empty:
                pass
    
    def _capture_loop(self):
        """Background thread for processing audio chunks"""
        while self.is_running:
            try:
                audio = self.audio_queue.get(timeout=0.1)
                
                # Pad or trim to chunk_size if needed
                if len(audio) < self.chunk_size:
                    audio = np.pad(audio, (0, self.chunk_size - len(audio)))
                elif len(audio) > self.chunk_size:
                    audio = audio[:self.chunk_size]
                
                if self.callback:
                    self.callback(audio)
                    
            except queue.Empty:
                continue
            except Exception as e:
                print(f"Error in capture loop: {e}")
    
    def start(self):
        """Start audio capture"""
        if self.is_running:
            return
        
        try:
            # Open audio stream
            self.stream = sd.InputStream(
                device=self.device,
                channels=1,
                samplerate=self.sample_rate,
                blocksize=self.chunk_size,
                callback=self._audio_callback,
                dtype=np.float32
            )
            
            self.stream.start()
            self.is_running = True
            
            # Start processing thread
            self.capture_thread = threading.Thread(target=self._capture_loop, daemon=True)
            self.capture_thread.start()
            
            print(f"Audio capture started: {self.sample_rate}Hz, chunk_size={self.chunk_size}")
            
        except Exception as e:
            print(f"Failed to start audio capture: {e}")
            raise
    
    def stop(self):
        """Stop audio capture"""
        self.is_running = False
        
        if self.stream:
            self.stream.stop()
            self.stream.close()
            self.stream = None
        
        if self.capture_thread:
            self.capture_thread.join(timeout=1.0)
            self.capture_thread = None
        
        # Clear queue
        while not self.audio_queue.empty():
            try:
                self.audio_queue.get_nowait()
            except queue.Empty:
                break
        
        print("Audio capture stopped")
    
    def __enter__(self):
        self.start()
        return self
    
    def __exit__(self, exc_type, exc_val, exc_tb):
        self.stop()

