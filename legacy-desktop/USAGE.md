# How to Use AI Clean Mic

## Quick Start Guide

### Step 1: Start the Application

```bash
python app/main.py
```

You should see:
- A microphone icon in your menu bar (top-right on macOS)
- Console output showing the service is running
- A notification popup

### Step 2: Configure Settings

1. **Click the menu bar icon** (or right-click → Settings)
2. In the Settings window:
   - **Select Input Device**: Choose your physical microphone
   - **Enable Noise Removal**: Toggle ON for background noise suppression
   - **Enable Voice Enhancement**: Toggle ON for voice clarity improvement
3. Click "Close"

### Step 3: Use in Applications

The processed audio is available as "AI Clean Mic" virtual microphone. Here's how to use it in different apps:

## Using with Zoom

1. Open Zoom
2. Go to **Settings** → **Audio**
3. Under **Microphone**, select **"AI Clean Mic"**
4. Test your microphone - you should hear the processed audio
5. Join a meeting - your voice will be noise-suppressed!

## Using with Discord

1. Open Discord
2. Go to **User Settings** → **Voice & Video**
3. Under **Input Device**, select **"AI Clean Mic"**
4. Test your microphone using the test feature
5. Join a voice channel - your voice will be enhanced!

## Using with Microsoft Teams

1. Open Teams
2. Click your profile → **Settings** → **Devices**
3. Under **Microphone**, select **"AI Clean Mic"**
4. Test the microphone
5. Join a meeting!

## Using with OBS (Streaming)

1. Open OBS
2. Go to **Settings** → **Audio**
3. Under **Mic/Auxiliary Audio**, select **"AI Clean Mic"**
4. Add an Audio Input Capture source if needed
5. Start streaming with clean audio!

## Using with Chrome/Web Browsers

1. Open Chrome Settings → **Privacy and security** → **Site Settings** → **Microphone**
2. Or when a website asks for microphone permission:
   - Click the lock icon in the address bar
   - Under **Microphone**, select **"AI Clean Mic"**
3. Use it in Google Meet, WebEx, or any web-based video call

## Using with QuickTime (Recording)

1. Open QuickTime Player
2. Go to **File** → **New Audio Recording**
3. Click the dropdown arrow next to the record button
4. Select **"AI Clean Mic"** as the microphone
5. Record with noise suppression!

## Troubleshooting

### Can't find "AI Clean Mic" in app settings?

**On macOS:**
- The virtual microphone uses a loopback approach
- It may appear as a different name or may not appear in all apps
- For production use, install the CoreAudio HAL driver (see BUILD.md)

**Alternative:**
- Some apps may show it as a regular audio input device
- Look for it in the system audio settings first:
  - System Preferences → Sound → Input
  - Check if "AI Clean Mic" appears there

### Audio not working?

1. Check the console output for errors
2. Verify the service is running (look for stats in console)
3. Make sure your physical microphone is selected in Settings
4. Check system audio permissions:
   - System Preferences → Security & Privacy → Microphone
   - Ensure Terminal/Python has microphone access

### High latency or dropouts?

1. Close other audio-intensive applications
2. Reduce chunk size in code (may increase latency slightly)
3. Disable voice enhancement if only noise removal is needed
4. Check system resources (CPU, memory)

## Tips for Best Results

1. **Position your microphone correctly**: The AI works best with clear voice input
2. **Adjust settings**: Toggle noise removal and voice enhancement based on your environment
3. **Monitor performance**: Check the console for latency stats (should be < 10ms)
4. **Train a model**: For production use, train a model on your data (see model/TRAINING.md)

## Stopping the Application

1. **Right-click the menu bar icon** → **Quit**
2. Or press `Ctrl+C` in the terminal
3. The service will stop gracefully

## Next Steps

- Train a custom model for better noise suppression (see `model/TRAINING.md`)
- Install the CoreAudio HAL driver for better system integration (see `BUILD.md`)
- Customize settings in `app/service.py` for your use case

