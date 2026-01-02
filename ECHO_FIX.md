# Fixing Echo/Feedback Issue

## The Problem

The echo you're hearing is caused by a **feedback loop**:
1. Audio is processed and output to speakers
2. Speakers play the audio
3. Your microphone picks it up again
4. Creates an echo/feedback loop

## The Solution: Use BlackHole Virtual Audio Driver

BlackHole is a free, open-source virtual audio driver for macOS that creates a virtual audio device without outputting to speakers.

### Installation

**Option 1: Using Homebrew (Recommended)**
```bash
brew install blackhole-2ch
```

**Option 2: Manual Download**
1. Go to: https://github.com/ExistentialAudio/BlackHole
2. Download the latest release
3. Install the `.pkg` file
4. Restart your Mac

### After Installation

1. **Restart the AI Clean Mic app**
2. The app will automatically detect BlackHole
3. **In Discord/other apps:**
   - Select **"BlackHole 2ch"** (or "BlackHole 16ch") as your microphone input
   - NOT "AI Clean Mic" (that was causing the echo)

### How It Works

- AI Clean Mic processes your audio
- Outputs to **BlackHole** (virtual device, not speakers)
- Discord selects **BlackHole** as input
- No feedback loop = No echo!

## Alternative: Use Headphones

If you don't want to install BlackHole:
- Use **headphones** instead of speakers
- This prevents the microphone from picking up speaker output
- No feedback loop = No echo

## Current Behavior

The app now:
- ✅ Processes audio (noise removal works)
- ⚠️  Won't output to speakers (prevents feedback)
- ⚠️  Virtual mic only works if BlackHole is installed

Install BlackHole to get the full virtual microphone functionality without echo!

