# Quick Start Guide

Get AI Clean Mic running in 5 minutes.

## Prerequisites Check

```bash
# Check Python version (need 3.9+)
python3 --version

# Check if pip is available
pip3 --version
```

## Installation (macOS)

```bash
# 1. Install dependencies
pip3 install -r requirements.txt

# 2. Run the app
python3 app/main.py
```

The app will appear in your menu bar. Click the icon to open settings.

## Installation (Windows)

```cmd
# 1. Install dependencies
pip install -r requirements.txt

# 2. Run the app
python app/main.py
```

The app will appear in your system tray. Right-click the icon to open settings.

## First Run

1. **Launch the app** - Look for the microphone icon in menu bar (macOS) or system tray (Windows)
2. **Open Settings** - Click the icon and select "Settings..."
3. **Select Input Device** - Choose your physical microphone from the dropdown
4. **Enable Features** - Toggle "Noise Removal" and/or "Voice Enhancement"
5. **Use in Apps** - In Zoom, Discord, Teams, etc., select "AI Clean Mic" as your microphone

## Testing

Verify everything works:

```bash
# Test the audio pipeline
python3 scripts/test_audio_pipeline.py

# List available audio devices
python3 scripts/list_devices.py
```

## Troubleshooting

### "No module named 'torch'"
```bash
pip3 install torch torchaudio
```

### "Virtual microphone not appearing"
- The loopback implementation may not show as a separate device in all apps
- For production, install the CoreAudio HAL driver (macOS) or WASAPI driver (Windows)
- See `BUILD.md` for driver installation

### "High CPU usage"
- The model uses random weights by default (not trained)
- Train a model or use a pre-trained checkpoint for better performance
- See `model/TRAINING.md` for training instructions

### "Audio dropouts"
- Close other audio applications
- Check system audio sample rate (48kHz recommended)
- Increase buffer size in code if needed

## Next Steps

1. **Train a model**: See `model/TRAINING.md`
2. **Install virtual driver**: See `BUILD.md` for production deployment
3. **Customize settings**: Edit `app/service.py` for advanced configuration

## Support

- Full documentation: `README.md`
- Build instructions: `BUILD.md`
- Model training: `model/TRAINING.md`

