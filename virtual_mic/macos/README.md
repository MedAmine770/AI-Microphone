# macOS CoreAudio HAL Driver

This directory contains the CoreAudio HAL AudioDriver plugin for macOS that creates the "AI Clean Mic" virtual device.

## Architecture

The CoreAudio HAL (Hardware Abstraction Layer) allows creating virtual audio devices that appear in System Preferences and can be selected by any application.

## Building

### Prerequisites

- Xcode 12.0 or later
- macOS SDK 10.15 or later
- Administrator privileges

### Build Steps

1. Open `CoreAudioDriver.xcodeproj` in Xcode
2. Select the "CoreAudioDriver" scheme
3. Build for Release: `Product → Build` (Cmd+B)
4. The driver will be built to `build/Release/CoreAudioDriver.driver`

### Installation

```bash
# Copy driver to HAL plugins directory
sudo cp -r build/Release/CoreAudioDriver.driver /Library/Audio/Plug-Ins/HAL/

# Restart CoreAudio daemon
sudo launchctl kickstart -k system/com.apple.audio.coreaudiod
```

### Verification

1. Open System Preferences → Sound → Input
2. Verify "AI Clean Mic" appears in the device list
3. Select it and test audio input

## Implementation Notes

The CoreAudio HAL driver requires:
- Objective-C/C++ implementation
- AudioDriver subclass from CoreAudio framework
- Proper device property handling
- IOProc callbacks for audio streaming

For a production implementation, see Apple's documentation:
- [CoreAudio HAL Plug-in Programming Guide](https://developer.apple.com/library/archive/documentation/MusicAudio/Conceptual/CoreAudioOverview/Introduction/Introduction.html)

## Alternative: Loopback Approach

The Python implementation uses a loopback approach via sounddevice, which is simpler but less integrated. For production, implement the CoreAudio HAL driver for better system integration.

