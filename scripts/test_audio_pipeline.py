#!/usr/bin/env python3
"""
Test script for audio processing pipeline
Verifies that capture -> processing -> output works correctly
"""

import sys
import os
import numpy as np
import time

# Add parent directory to path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from audio_processing.audio_capture import AudioCapture
from audio_processing.audio_processor import AudioProcessor
from virtual_mic import VirtualMic


def test_audio_capture():
    """Test audio capture functionality"""
    print("Testing audio capture...")
    
    capture = AudioCapture()
    devices = capture.list_devices()
    
    print(f"Found {len(devices)} input devices:")
    for device in devices:
        print(f"  [{device['index']}] {device['name']}")
    
    if not devices:
        print("ERROR: No input devices found!")
        return False
    
    # Test capture
    frames_received = 0
    
    def callback(audio):
        nonlocal frames_received
        frames_received += 1
        print(f"Received frame {frames_received}: shape={audio.shape}, "
              f"dtype={audio.dtype}, range=[{audio.min():.3f}, {audio.max():.3f}]")
    
    capture.callback = callback
    
    try:
        capture.start()
        print("Capturing audio for 2 seconds...")
        time.sleep(2)
        capture.stop()
        
        if frames_received > 0:
            print(f"✓ Audio capture test passed ({frames_received} frames)")
            return True
        else:
            print("✗ Audio capture test failed (no frames received)")
            return False
    except Exception as e:
        print(f"✗ Audio capture test failed: {e}")
        return False


def test_model():
    """Test AI model functionality"""
    print("\nTesting AI model...")
    
    try:
        from model.noise_suppressor import create_model
        import torch
        
        model = create_model()
        device = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
        model = model.to(device)
        model.eval()
        
        print(f"Model created on device: {device}")
        
        # Test with dummy audio
        dummy_audio = np.random.randn(320).astype(np.float32) * 0.1
        
        processed = model.process_audio_chunk(dummy_audio, device=device)
        
        print(f"Input shape: {dummy_audio.shape}")
        print(f"Output shape: {processed.shape}")
        print(f"Output range: [{processed.min():.3f}, {processed.max():.3f}]")
        
        print("✓ Model test passed")
        return True
    except Exception as e:
        print(f"✗ Model test failed: {e}")
        import traceback
        traceback.print_exc()
        return False


def test_audio_processor():
    """Test audio processor"""
    print("\nTesting audio processor...")
    
    try:
        processor = AudioProcessor(
            sample_rate=16000,
            target_sample_rate=48000,
            chunk_size=320,
            noise_removal=True,
            voice_enhancement=False
        )
        
        # Test with dummy audio
        dummy_audio = np.random.randn(320).astype(np.float32) * 0.1
        
        processed = processor.process_chunk(dummy_audio)
        
        print(f"Input: {dummy_audio.shape}, {dummy_audio.dtype}")
        print(f"Output: {processed.shape}, {processed.dtype}")
        print(f"Upscaling: {len(processed) / len(dummy_audio):.2f}x")
        
        print("✓ Audio processor test passed")
        return True
    except Exception as e:
        print(f"✗ Audio processor test failed: {e}")
        import traceback
        traceback.print_exc()
        return False


def test_virtual_mic():
    """Test virtual microphone"""
    print("\nTesting virtual microphone...")
    
    try:
        virtual_mic = VirtualMic(
            sample_rate=48000,
            channels=1,
            device_name="AI Clean Mic Test"
        )
        
        # Test writing audio
        test_audio = np.random.randn(960).astype(np.float32) * 0.1
        
        virtual_mic.start()
        virtual_mic.write_audio(test_audio)
        time.sleep(0.1)
        virtual_mic.stop()
        
        print("✓ Virtual microphone test passed")
        return True
    except Exception as e:
        print(f"✗ Virtual microphone test failed: {e}")
        import traceback
        traceback.print_exc()
        return False


def test_full_pipeline():
    """Test full audio pipeline"""
    print("\nTesting full pipeline...")
    
    try:
        from app.service import AICleanMicService
        
        service = AICleanMicService(
            sample_rate=16000,
            target_sample_rate=48000,
            chunk_size=320,
            noise_removal=True,
            voice_enhancement=False
        )
        
        print("Starting service...")
        service.start()
        
        print("Running for 3 seconds...")
        time.sleep(3)
        
        stats = service.get_stats()
        print(f"Stats: {stats}")
        
        service.stop()
        
        if stats['frames_processed'] > 0:
            print("✓ Full pipeline test passed")
            return True
        else:
            print("✗ Full pipeline test failed (no frames processed)")
            return False
    except Exception as e:
        print(f"✗ Full pipeline test failed: {e}")
        import traceback
        traceback.print_exc()
        return False


def main():
    """Run all tests"""
    print("=" * 60)
    print("AI Clean Mic - Audio Pipeline Tests")
    print("=" * 60)
    
    results = []
    
    results.append(("Audio Capture", test_audio_capture()))
    results.append(("Model", test_model()))
    results.append(("Audio Processor", test_audio_processor()))
    results.append(("Virtual Mic", test_virtual_mic()))
    results.append(("Full Pipeline", test_full_pipeline()))
    
    print("\n" + "=" * 60)
    print("Test Results:")
    print("=" * 60)
    
    for name, passed in results:
        status = "✓ PASS" if passed else "✗ FAIL"
        print(f"{name:20s} {status}")
    
    all_passed = all(result[1] for result in results)
    
    print("=" * 60)
    if all_passed:
        print("All tests passed!")
        return 0
    else:
        print("Some tests failed. Please check the errors above.")
        return 1


if __name__ == "__main__":
    sys.exit(main())

