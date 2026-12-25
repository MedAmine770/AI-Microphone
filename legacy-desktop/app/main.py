"""
Main application entry point
Background service with menu bar / system tray icon
"""

import sys
import os
import signal
import threading
import time
from typing import Optional

# Add parent directory to path
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from audio_processing.audio_capture import AudioCapture
from audio_processing.audio_processor import AudioProcessor
from virtual_mic import VirtualMic
from app.service import AICleanMicService
from app.ui import create_ui


def main():
    """Main entry point"""
    print("\n" + "="*60)
    print("AI Clean Mic - Starting...")
    print("="*60)
    
    # Create service
    service = AICleanMicService()
    
    # Setup signal handlers for graceful shutdown
    def signal_handler(sig, frame):
        print("\nShutting down...")
        service.stop()
        sys.exit(0)
    
    signal.signal(signal.SIGINT, signal_handler)
    signal.signal(signal.SIGTERM, signal_handler)
    
    # Check if running in headless mode (no display)
    try:
        # Create and start UI
        app = create_ui(service)
        has_gui = True
    except Exception as e:
        print(f"GUI not available: {e}")
        print("Running in headless mode (terminal only)")
        has_gui = False
        app = None
    
    # Start service
    service.start()
    
    if has_gui:
        print("\n" + "="*70)
        print(" " * 25 + "📍 FLOATING BUBBLE UI")
        print("="*70)
        print("\n   Look at the CENTER of your screen!")
        print("   → You should see a GRAY or RED CIRCLE (the bubble)")
        print("   → It's a floating bubble that you can move around")
        print("   → CLICK it to toggle service ON/OFF")
        print("   → DRAG it to move it anywhere on screen")
        print("\n   If you don't see it:")
        print("   → It might be very transparent")
        print("   → Look carefully at the center of your screen")
        print("   → Try moving your mouse around - it becomes more visible on hover")
        print("\n   💡 The service runs even if you can't see the bubble!")
        print("="*70 + "\n")
        
        # Run UI event loop
        try:
            app.exec()
        except KeyboardInterrupt:
            pass
        finally:
            service.stop()
    else:
        # Terminal-only mode
        print("\n" + "="*60)
        print("TERMINAL MODE - Controls:")
        print("="*60)
        print("Press 's' to show settings/stats")
        print("Press 't' to toggle noise removal")
        print("Press 'v' to toggle voice enhancement")
        print("Press 'q' or Ctrl+C to quit")
        print("="*60 + "\n")
        
        import select
        import tty
        import termios
        
        old_settings = termios.tcgetattr(sys.stdin)
        tty.setraw(sys.stdin.fileno())
        
        try:
            while True:
                if select.select([sys.stdin], [], [], 0.1)[0]:
                    key = sys.stdin.read(1)
                    if key == 'q' or key == '\x03':  # q or Ctrl+C
                        break
                    elif key == 's':
                        stats = service.get_stats()
                        print(f"\nStats: {stats['frames_processed']} frames, "
                              f"avg latency: {stats.get('avg_latency_ms', 0):.2f}ms")
                    elif key == 't':
                        service.set_noise_removal(not service.noise_removal)
                        print(f"\nNoise Removal: {'ON' if service.noise_removal else 'OFF'}")
                    elif key == 'v':
                        service.set_voice_enhancement(not service.voice_enhancement)
                        print(f"Voice Enhancement: {'ON' if service.voice_enhancement else 'OFF'}")
        finally:
            termios.tcsetattr(sys.stdin, termios.TCSADRAIN, old_settings)
            service.stop()


if __name__ == "__main__":
    main()

