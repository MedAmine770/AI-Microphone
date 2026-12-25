"""
macOS Virtual Microphone using CoreAudio
Creates a virtual audio device that applications can use
"""

import numpy as np
from typing import Optional, Callable
import sounddevice as sd
import threading
import queue


class MacOSVirtualMic:
    """
    Virtual microphone for macOS using CoreAudio loopback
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
        
        # For macOS, we use a loopback approach with sounddevice
        # In production, this would use a CoreAudio HAL plugin
        self._setup_virtual_device()
    
    def _setup_virtual_device(self):
        """Setup virtual audio device (placeholder for CoreAudio HAL)"""
        # Note: Full CoreAudio HAL implementation requires Objective-C/C++
        # This is a simplified version using sounddevice loopback
        # For production, implement CoreAudio HAL AudioDriver plugin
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
            if len(audio) < frames:
                padding = np.zeros((frames - len(audio), self.channels), dtype=np.float32)
                audio = np.vstack([audio, padding])
            elif len(audio) > frames:
                audio = audio[:frames]
            
            # Copy to output buffer
            outdata[:] = audio.astype(np.float32)
            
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
            # IMPORTANT: We don't use OutputStream here because it causes feedback loops
            # Instead, we need to use BlackHole virtual audio driver or similar
            # For now, we'll just queue the audio but not output to speakers
            
            # Check if BlackHole is available
            devices = sd.query_devices()
            blackhole_found = False
            blackhole_device = None
            
            for i, device in enumerate(devices):
                if 'blackhole' in device['name'].lower() or 'loopback' in device['name'].lower():
                    blackhole_found = True
                    blackhole_device = i
                    print(f"Found virtual audio device: {device['name']} (index {i})")
                    break
            
            if blackhole_found and blackhole_device is not None:
                # Use BlackHole virtual audio driver
                print(f"Using BlackHole virtual audio driver (device {blackhole_device})")
                self.stream = sd.OutputStream(
                    device=blackhole_device,  # Output to BlackHole, not speakers
                    samplerate=self.sample_rate,
                    channels=self.channels,
                    blocksize=960,  # 20ms at 48kHz
                    callback=self._output_callback,
                    dtype=np.float32
                )
                self.stream.start()
                self.is_running = True
                print(f"Virtual mic '{self.device_name}' started: {self.sample_rate}Hz")
                print("✅ Audio routed to BlackHole - no feedback loop!")
                print("   → Select 'BlackHole' as microphone in Discord/other apps")
            else:
                # No BlackHole found - don't output to speakers (prevents feedback)
                print("⚠️  WARNING: BlackHole virtual audio driver not found!")
                print("   → Installing BlackHole will prevent echo/feedback")
                print("   → Download from: https://github.com/ExistentialAudio/BlackHole")
                print("   → Or use: brew install blackhole-2ch")
                print("\n   For now, virtual mic is disabled to prevent feedback.")
                print("   Audio processing continues, but no virtual mic output.")
                self.is_running = False
                return
            
        except Exception as e:
            print(f"Failed to start virtual mic: {e}")
            print("   Virtual mic disabled to prevent feedback loop")
            self.is_running = False
            # Don't raise - allow service to continue without virtual mic
    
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


# Note: For production macOS deployment, implement a CoreAudio HAL AudioDriver plugin
# This requires Objective-C/C++ code and Xcode project. See virtual_mic/macos/CoreAudioDriver
# for the full implementation.

