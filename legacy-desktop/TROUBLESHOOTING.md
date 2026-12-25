# Troubleshooting - Bubble Disappearing on macOS

## Issue: Bubble disappears after ~5 seconds

This is a known macOS behavior where the system hides floating windows that are:
- Very transparent
- Don't have focus
- Are considered "background" windows

## Solutions

### 1. Check macOS Accessibility Settings

macOS might be hiding the window due to accessibility settings:

1. Open **System Settings** → **Privacy & Security** → **Accessibility**
2. Make sure **Terminal** (or Python) has accessibility permissions
3. If not, add it and restart the app

### 2. Check Mission Control Settings

1. Open **System Settings** → **Desktop & Dock** → **Mission Control**
2. Make sure "Displays have separate Spaces" is OFF (if you have multiple displays)
3. Try disabling "Automatically rearrange Spaces based on most recent use"

### 3. Use Keyboard Shortcut

Press **Cmd+Shift+B** to restore the bubble if it disappears.

### 4. Check Terminal Output

When the bubble disappears, check the terminal for messages like:
- "⚠️ Bubble was hidden, showing it again"
- "⚠️ Opacity was too low"

This tells you what's happening.

### 5. Alternative: Use System Tray Menu

If the bubble keeps disappearing:
1. Look for a small icon in your menu bar (top-right)
2. Right-click it → "Show Bubble"
3. Or left-click it to restore

### 6. macOS Window Management

macOS aggressively manages windows. The bubble is now set to:
- **100% opacity** (fully visible, no transparency)
- **Tool window type** (designed for floating widgets)
- **Always on top** (stays above other windows)

If it still disappears, macOS might be overriding these settings.

## Workaround: Keep Terminal Visible

Since the service keeps running even if the bubble disappears:
- Watch the terminal for stats: "Stats: X frames, avg latency: Xms"
- The audio processing continues in the background
- Use the bubble when you need to toggle on/off

## If Nothing Works

The bubble disappearing is a macOS limitation. The service still works - you just can't see the visual indicator. You can:
1. Control it via terminal (if we add terminal commands)
2. Use the system tray menu (if visible)
3. Just let it run - it processes audio automatically

