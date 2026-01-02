#!/bin/bash
# macOS Installation Script
# Installs AI Clean Mic and sets up virtual microphone

set -e

echo "AI Clean Mic - macOS Installation"
echo "=================================="

# Check for administrator privileges
if [ "$EUID" -ne 0 ]; then 
    echo "This script requires administrator privileges."
    echo "Please run with: sudo ./macos_install.sh"
    exit 1
fi

# Get script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

echo "Project directory: $PROJECT_DIR"

# Install Python dependencies
echo ""
echo "Installing Python dependencies..."
cd "$PROJECT_DIR"
python3 -m pip install --upgrade pip
python3 -m pip install -r requirements.txt

# Build and install CoreAudio driver (if available)
if [ -d "$PROJECT_DIR/virtual_mic/macos/CoreAudioDriver.xcodeproj" ]; then
    echo ""
    echo "Building CoreAudio driver..."
    cd "$PROJECT_DIR/virtual_mic/macos"
    xcodebuild -project CoreAudioDriver.xcodeproj \
               -scheme CoreAudioDriver \
               -configuration Release \
               -derivedDataPath build
    
    echo ""
    echo "Installing CoreAudio driver..."
    DRIVER_PATH="build/Build/Products/Release/CoreAudioDriver.driver"
    if [ -d "$DRIVER_PATH" ]; then
        sudo cp -r "$DRIVER_PATH" /Library/Audio/Plug-Ins/HAL/
        echo "Driver installed to /Library/Audio/Plug-Ins/HAL/"
    else
        echo "Warning: Driver not found at $DRIVER_PATH"
    fi
else
    echo ""
    echo "Note: CoreAudio driver project not found. Using loopback mode."
fi

# Restart CoreAudio
echo ""
echo "Restarting CoreAudio daemon..."
sudo launchctl kickstart -k system/com.apple.audio.coreaudiod

# Create application launcher
echo ""
echo "Creating application launcher..."
LAUNCHER_DIR="$HOME/Applications"
mkdir -p "$LAUNCHER_DIR"

cat > "$LAUNCHER_DIR/AI Clean Mic.command" << 'EOF'
#!/bin/bash
cd "$(dirname "$0")/../../AI mic"
source venv/bin/activate 2>/dev/null || true
python3 app/main.py
EOF

chmod +x "$LAUNCHER_DIR/AI Clean Mic.command"

echo ""
echo "Installation complete!"
echo ""
echo "To run AI Clean Mic:"
echo "  1. Open Applications folder"
echo "  2. Double-click 'AI Clean Mic.command'"
echo ""
echo "Or from terminal:"
echo "  cd '$PROJECT_DIR' && python3 app/main.py"

