# Windows WASAPI Virtual Audio Driver

This directory contains the WASAPI virtual audio driver for Windows that creates the "AI Clean Mic" virtual device.

## Architecture

WASAPI (Windows Audio Session API) allows creating virtual audio devices that appear in Windows Sound settings and can be selected by any application.

## Building

### Prerequisites

- Visual Studio 2019 or later
- Windows SDK 10.0 or later
- Windows Driver Kit (WDK) for kernel-mode driver (optional)
- Administrator privileges

### Build Steps

1. Open `VirtualAudioDriver.sln` in Visual Studio
2. Select Release configuration
3. Build Solution: `Build → Build Solution` (F7)
4. The driver will be built to `x64/Release/`

### Installation

```batch
# Run installer as administrator
install_driver.bat
```

Or manually:
```batch
# Copy driver files
copy VirtualAudioDriver.dll %WINDIR%\System32\
copy VirtualAudioDriver.inf %WINDIR%\System32\

# Install driver
pnputil /add-driver VirtualAudioDriver.inf /install
```

### Verification

1. Open Settings → System → Sound → Input
2. Verify "AI Clean Mic" appears in the device list
3. Select it and test audio input

## Implementation Notes

The WASAPI virtual audio driver requires:
- C++/COM implementation
- IAudioClient interface implementation
- Proper device enumeration
- Audio streaming callbacks

For a production implementation, see Microsoft's documentation:
- [WASAPI Programming Guide](https://docs.microsoft.com/en-us/windows/win32/coreaudio/wasapi)
- [Virtual Audio Cable](https://vb-audio.com/Cable/) (reference implementation)

## Alternative: Loopback Approach

The Python implementation uses a loopback approach via sounddevice, which is simpler but less integrated. For production, implement the WASAPI virtual audio driver for better system integration.

