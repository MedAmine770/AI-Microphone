# Build Instructions

Complete guide for building and deploying AI Clean Mic on macOS and Windows.

## Prerequisites

### Common Requirements

- Python 3.9 or higher
- pip package manager
- 4GB+ RAM
- 2GB+ free disk space

### macOS Requirements

- macOS 10.15 (Catalina) or later
- Xcode Command Line Tools: `xcode-select --install`
- Administrator privileges for driver installation

### Windows Requirements

- Windows 10 or later
- Visual Studio 2019+ (for driver compilation, optional)
- Administrator privileges for driver installation

## Installation Steps

### Step 1: Install Python Dependencies

```bash
# Create virtual environment (recommended)
python3 -m venv venv
source venv/bin/activate  # macOS/Linux
# or
venv\Scripts\activate  # Windows

# Install dependencies
pip install -r requirements.txt
```

### Step 2: Install Virtual Microphone Driver

#### macOS

**Option A: Use Loopback (Simpler, for testing)**

The Python implementation uses a loopback approach that doesn't require a custom driver. This works for testing but may not appear as a separate device in all applications.

**Option B: Install CoreAudio HAL Driver (Production)**

```bash
cd virtual_mic/macos

# Build driver (requires Xcode)
xcodebuild -project CoreAudioDriver.xcodeproj \
           -scheme CoreAudioDriver \
           -configuration Release

# Install driver (requires sudo)
sudo cp -r build/Release/CoreAudioDriver.driver \
    /Library/Audio/Plug-Ins/HAL/

# Restart CoreAudio daemon
sudo launchctl kickstart -k system/com.apple.audio.coreaudiod
```

**Verification:**
- Open System Preferences → Sound → Input
- "AI Clean Mic" should appear in the device list

#### Windows

**Option A: Use Loopback (Simpler, for testing)**

The Python implementation uses a loopback approach. For production, install a proper virtual audio driver.

**Option B: Install WASAPI Virtual Driver (Production)**

```bash
cd virtual_mic/windows

# Run installer as Administrator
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

**Verification:**
- Open Settings → System → Sound → Input
- "AI Clean Mic" should appear in the device list

### Step 3: Download or Train Model

The application works with a randomly initialized model for testing, but for production use, you need a trained model.

**Option A: Use Pre-trained Model (if available)**

Place the model checkpoint file (`model.pth`) in the project root or specify the path when running.

**Option B: Train Your Own Model**

See `model/TRAINING.md` for training instructions (if provided).

**Option C: Use Random Weights (Testing Only)**

The application will use randomly initialized weights, which won't provide noise suppression but allows testing the pipeline.

### Step 4: Run the Application

```bash
# From project root
python app/main.py
```

The application will:
1. Start in the background
2. Show a menu bar icon (macOS) or system tray icon (Windows)
3. Begin processing audio from your default microphone

## Building for Distribution

### macOS App Bundle

```bash
# Install py2app
pip install py2app

# Build app bundle
python setup_macos.py py2app

# The app bundle will be in dist/
```

### Windows Executable

```bash
# Install PyInstaller
pip install pyinstaller

# Build executable
pyinstaller --onefile --windowed --name "AI Clean Mic" app/main.py

# The executable will be in dist/
```

### Creating Installers

#### macOS

Use `create-dmg` or PackageMaker to create a `.dmg` or `.pkg` installer.

#### Windows

Use Inno Setup or NSIS to create a `.exe` installer that:
1. Installs Python dependencies
2. Installs the virtual audio driver
3. Creates a startup shortcut
4. Registers the application

## Performance Tuning

### Reduce Latency

- Decrease `chunk_size` in `app/service.py` (minimum: 160 samples = 10ms at 16kHz)
- Use GPU acceleration if available
- Close other audio-intensive applications

### Reduce CPU Usage

- Increase `chunk_size` (trade-off: higher latency)
- Disable voice enhancement if only noise removal is needed
- Use CPU-optimized PyTorch build

### Memory Optimization

- Use smaller model (reduce `base_channels` in model)
- Process smaller batches
- Disable unnecessary features

## Troubleshooting

### Virtual microphone not appearing

**macOS:**
```bash
# Check driver installation
ls -la /Library/Audio/Plug-Ins/HAL/

# Restart CoreAudio
sudo killall coreaudiod

# Check system logs
log show --predicate 'process == "coreaudiod"' --last 5m
```

**Windows:**
```batch
# Check device manager
devmgmt.msc

# Reinstall driver
pnputil /delete-driver VirtualAudioDriver.inf /uninstall
pnputil /add-driver VirtualAudioDriver.inf /install
```

### High CPU usage

- Check if GPU acceleration is working: Look for "Using device: cuda" in logs
- Reduce model complexity
- Increase chunk size

### Audio dropouts

- Check system audio sample rate matches (48kHz recommended)
- Increase buffer sizes
- Close other audio applications
- Check system resources (CPU, memory)

### Import errors

```bash
# Reinstall dependencies
pip install --upgrade -r requirements.txt

# Check Python version
python --version  # Should be 3.9+

# Verify virtual environment
which python  # Should point to venv
```

## Development

### Running Tests

```bash
# Test audio capture
python -c "from audio_processing.audio_capture import AudioCapture; c = AudioCapture(); print(c.list_devices())"

# Test model
python -c "from model.noise_suppressor import create_model; m = create_model(); print('Model created successfully')"
```

### Debug Mode

Set environment variable for verbose logging:
```bash
export AI_CLEAN_MIC_DEBUG=1
python app/main.py
```

## Next Steps

1. Train or obtain a production-quality noise suppression model
2. Implement full CoreAudio HAL driver (macOS) or WASAPI driver (Windows)
3. Add auto-startup functionality
4. Create distribution installers
5. Add model update mechanism

