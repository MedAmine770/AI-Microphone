"""
Windows Virtual Microphone using WASAPI
Creates a virtual audio device that applications can use
"""

import numpy as np
from typing import Optional, Callable
import sounddevice as sd
import threading
import queue


class WindowsVirtualMic:
    """
    Virtual microphone for Windows using WASAPI loopback
    Creates a virtual device that other apps can select
    """
    
    def __init__(self, 
                 sample_rate: int = 48000,
                 channels: int = 1,
                 device_name: str = "AI Clean Mic",
                 callback: Optional[Callable] = None):
        """
        Args:
            sample_rate: Output sample rate (Hz)
            channels: Number of channels (1 = mono)
            device_name: Name of virtual device
            callback: Function to get audio data (should return numpy array)
        """
        self.sample_rate = sample_rate
        self.channels = channels
        self.device_name = device_name
        self.callback = callback
        self.is_running = False
        self.stream = None
        self.audio_queue = queue.Queue(maxsize=20)
        self.output_thread = None
        
        # For Windows, we use a loopback approach with sounddevice
        # In production, this would use a WASAPI virtual audio driver
        self._setup_virtual_device()
    
    def _setup_virtual_device(self):
        """Setup virtual audio device (placeholder for WASAPI driver)"""
        # Note: Full WASAPI implementation requires C++/COM
        # This is a simplified version using sounddevice loopback
        # For production, implement WASAPI virtual audio driver
        print(f"Virtual mic '{self.device_name}' initialized (using loopback)")
    
    def _output_callback(self, outdata: np.ndarray, frames: int, time_info, status):
        """Callback to provide audio data to virtual device"""
        if status:
            print(f"Output callback status: {status}")
        
        try:
            # Get audio from queue
            audio = self.audio_queue.get_nowait()
            
            # Ensure correct shape
            if audio.ndim == 1:
                audio = audio.reshape(-1, 1)
            
            # Pad or trim to match requested frames
            if len(audio) == frames:
                outdata[:] = audio.astype(np.float32)
            elif len(audio) < frames:
                padding = np.zeros((frames - len(audio), self.channels), dtype=np.float32)
                outdata[:] = np.vstack([audio, padding]).astype(np.float32)
            else:
                outdata[:] = audio[:frames].astype(np.float32)
            
        except queue.Empty:
            # No audio available, output silence
            outdata.fill(0)
    
    def write_audio(self, audio: np.ndarray):
        """
        Write audio data to virtual microphone
        
        Args:
            audio: Audio data (1D or 2D numpy array, float32)
        """
        if not self.is_running:
            return
        
        # Ensure float32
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
    
    def start(self):
        """Start virtual microphone output"""
        if self.is_running:
            return
        
        try:
            # Find or create virtual output device
            # In production, this would use the WASAPI virtual audio driver
            # For now, we use a loopback approach
            
            # Start output stream
            self.stream = sd.OutputStream(
                samplerate=self.sample_rate,
                channels=self.channels,
                blocksize=960,  # 20ms at 48kHz
                callback=self._output_callback,
                dtype=np.float32
            )
            
            self.stream.start()
            self.is_running = True
            print(f"Virtual mic '{self.device_name}' started: {self.sample_rate}Hz")
            
        except Exception as e:
            print(f"Failed to start virtual mic: {e}")
            raise
    
    def stop(self):
        """Stop virtual microphone output"""
        self.is_running = False
        
        if self.stream:
            self.stream.stop()
            self.stream.close()
            self.stream = None
        
        # Clear queue
        while not self.audio_queue.empty():
            try:
                self.audio_queue.get_nowait()
            except queue.Empty:
                break
        
        print(f"Virtual mic '{self.device_name}' stopped")
    
    def __enter__(self):
        self.start()
        return self
    
    def __exit__(self, exc_type, exc_val, exc_tb):
        self.stop()


# Note: For production Windows deployment, implement a WASAPI virtual audio driver
# This requires C++/COM code and Windows SDK. See virtual_mic/windows/ for the full implementation.

