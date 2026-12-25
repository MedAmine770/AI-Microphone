#!/usr/bin/env python3
"""
List available audio input and output devices
"""

import sys
import os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import sounddevice as sd

print("=" * 60)
print("Available Audio Devices")
print("=" * 60)

devices = sd.query_devices()
print(f"\nTotal devices: {len(devices)}\n")

print("INPUT DEVICES:")
print("-" * 60)
for i, device in enumerate(devices):
    if device['max_input_channels'] > 0:
        print(f"[{i:2d}] {device['name']}")
        print(f"     Channels: {device['max_input_channels']}, "
              f"Sample Rate: {device['default_samplerate']:.0f} Hz")
        if device['hostapi'] == sd.query_hostapis(device['hostapi'])['name']:
            print(f"     API: {sd.query_hostapis(device['hostapi'])['name']}")
        print()

print("\nOUTPUT DEVICES:")
print("-" * 60)
for i, device in enumerate(devices):
    if device['max_output_channels'] > 0:
        print(f"[{i:2d}] {device['name']}")
        print(f"     Channels: {device['max_output_channels']}, "
              f"Sample Rate: {device['default_samplerate']:.0f} Hz")
        print()

print("\nDEFAULT DEVICES:")
print("-" * 60)
default_input = sd.query_devices(kind='input')
default_output = sd.query_devices(kind='output')
print(f"Default Input:  [{sd.default.device[0]}] {default_input['name']}")
print(f"Default Output: [{sd.default.device[1]}] {default_output['name']}")

