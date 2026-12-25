"""
Minimal UI for AI Clean Mic
Floating bubble interface
"""

import sys
import os
import platform

# Add parent directory to path for imports
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from PyQt6.QtWidgets import (QApplication, QSystemTrayIcon, QMenu, QWidget, 
                             QVBoxLayout, QHBoxLayout, QLabel, QCheckBox, 
                             QPushButton, QComboBox, QDialog)
from PyQt6.QtCore import Qt, QTimer, QPoint, QPropertyAnimation, QEasingCurve, pyqtProperty, QRect
from PyQt6.QtGui import QIcon, QPixmap, QPainter, QColor, QMouseEvent, QBrush, QKeySequence, QShortcut
from typing import Optional
from app.service import AICleanMicService


class FloatingBubble(QWidget):
    """
    Floating bubble widget that can be moved around the screen
    Shows active (red) or inactive (gray) state
    """
    
    def __init__(self, service: AICleanMicService, parent=None):
        super().__init__(parent)
        self.service = service
        self.is_active = False
        self.dragging = False
        self.drag_position = QPoint()
        self.drag_start_pos = QPoint()
        self.has_moved = False  # Track if mouse moved during press
        
        # Set window properties - try a simpler approach that macOS won't hide
        # Use Tool window type which is designed for floating widgets
        flags = (
            Qt.WindowType.FramelessWindowHint |
            Qt.WindowType.WindowStaysOnTopHint |
            Qt.WindowType.Tool  # Tool windows stay visible on macOS
        )
        self.setWindowFlags(flags)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground)
        # Make sure it accepts mouse events properly
        self.setAttribute(Qt.WidgetAttribute.WA_AcceptTouchEvents, False)
        self.setMouseTracking(True)  # Track mouse for better drag handling
        
        # Make it a floating window that macOS respects
        self.setWindowModality(Qt.WindowModality.NonModal)
        
        # On macOS, set the window level to floating (keeps it above normal windows)
        # This might require macOS-specific code, but we'll try with PyQt6 flags
        
        # Set size and position
        self.setFixedSize(60, 60)
        self._set_initial_position()
        
        # Set opacity - make it FULLY visible so macOS doesn't hide it
        # On macOS, transparent windows can be hidden by the system
        # Use 100% opacity - fully visible (no transparency)
        self.setWindowOpacity(1.0)  # 100% opacity = fully visible (no transparency)
        
        # Make sure it's visible and stays visible
        self.setVisible(True)
        self.show()
        
        # Keep it visible - add a timer to ensure it doesn't disappear
        self.visibility_timer = QTimer()
        self.visibility_timer.timeout.connect(self._ensure_visible)
        self.visibility_timer.start(100)  # Check every 100ms - extremely aggressive
        
        # Keep it visible - don't fade at all, keep it very visible
        # Don't fade - keep it at 80% opacity so macOS doesn't hide it
        # QTimer.singleShot(2000, lambda: self.setWindowOpacity(0.6))  # Disabled - keep it visible
    
    def _ensure_visible(self):
        """Ensure the bubble stays visible - called regularly by timer"""
        # Aggressively keep it visible
        try:
            # Debug: Check window state
            is_visible = self.isVisible()
            is_minimized = self.isMinimized()
            opacity = self.windowOpacity()
            
            # Check if window is minimized or hidden
            if is_minimized:
                self.showNormal()
                print(f"⚠️  Bubble was minimized, restoring (opacity: {opacity:.2f})")
            
            # Always show and raise - be more aggressive on macOS
            if not is_visible:
                print(f"⚠️  Bubble is not visible! Restoring... (opacity: {opacity:.2f}, minimized: {is_minimized})")
                self.show()
                self.raise_()
                self.activateWindow()
                # Force it to be visible
                self.setWindowState(self.windowState() & ~Qt.WindowState.WindowMinimized)
                QApplication.processEvents()
            
            # Always keep it on top and visible - do this every time
            self.raise_()
            
            # Force a repaint to keep it visible
            self.update()
            self.repaint()
            
            # Ensure window state is correct
            if self.windowState() & Qt.WindowState.WindowMinimized:
                self.setWindowState(self.windowState() & ~Qt.WindowState.WindowMinimized)
                self.show()
                self.raise_()
            
            # Make sure opacity stays at 100% (macOS hides transparent windows)
            # Keep it fully visible - no transparency
            if opacity < 0.95:
                self.setWindowOpacity(1.0)
                if opacity < 0.9:  # Only print if it was significantly low
                    print(f"⚠️  Opacity was too low ({opacity:.2f}), restoring to 1.0")
            
            # Also periodically force it to stay on top
            # Do this less frequently to avoid macOS hiding it
            import time
            if not hasattr(self, '_last_raise_time'):
                self._last_raise_time = 0
            current_time = time.time()
            if current_time - self._last_raise_time > 1:  # Every 1 second
                self.raise_()
                self._last_raise_time = current_time
            
        except Exception as e:
            print(f"⚠️  Error in _ensure_visible: {e}")
            # Try to recover
            try:
                self.show()
                self.raise_()
            except:
                pass
        
        # Update timer to check service status
        self.update_timer = QTimer()
        self.update_timer.timeout.connect(self._update_state)
        self.update_timer.start(500)  # Update every 500ms
        
        # Initial state
        self._update_state()
    
    def _set_initial_position(self):
        """Set initial position to center of screen for visibility"""
        try:
            app = QApplication.instance()
            if app:
                screen = app.primaryScreen()
                if screen:
                    screen_geometry = screen.availableGeometry()
                    # Center of screen
                    x = (screen_geometry.width() - self.width()) // 2
                    y = (screen_geometry.height() - self.height()) // 2
                    self.move(x, y)
                    print(f"✅ Bubble positioned at center: ({x}, {y})")
                    print(f"   Screen size: {screen_geometry.width()}x{screen_geometry.height()}")
                else:
                    # Fallback to center
                    self.move(400, 300)
                    print("⚠️  Bubble positioned at (400, 300) - fallback")
            else:
                self.move(400, 300)
                print("⚠️  Bubble positioned at (400, 300) - no app instance")
        except Exception as e:
            print(f"❌ Error setting position: {e}")
            # Fallback to center
            self.move(400, 300)
            print("⚠️  Bubble positioned at (400, 300) - error fallback")
    
    def _update_state(self):
        """Update bubble state based on service status"""
        was_active = self.is_active
        self.is_active = self.service.is_running
        
        if was_active != self.is_active:
            self.update()  # Repaint the bubble
    
    def paintEvent(self, event):
        """Draw the bubble"""
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        
        # Choose color based on state
        if self.is_active:
            color = QColor(255, 0, 0, 255)  # Red when active
        else:
            color = QColor(128, 128, 128, 255)  # Gray when inactive
        
        # Draw circle
        painter.setBrush(QBrush(color))
        painter.setPen(Qt.PenStyle.NoPen)
        painter.drawEllipse(5, 5, 50, 50)
        
        # Draw microphone icon in center
        painter.setPen(QColor(255, 255, 255))
        painter.setBrush(QColor(255, 255, 255))
        
        # Microphone body (small circle)
        painter.drawEllipse(20, 20, 20, 20)
        
        # Microphone stand
        painter.drawRect(28, 38, 4, 8)
    
    def mousePressEvent(self, event: QMouseEvent):
        """Handle mouse press - start tracking for drag or click"""
        if event.button() == Qt.MouseButton.LeftButton:
            self.dragging = True
            self.has_moved = False  # Reset movement flag - will be set to True if mouse moves
            self.drag_start_pos = event.globalPosition().toPoint()
            self.drag_position = event.globalPosition().toPoint() - self.frameGeometry().topLeft()
            # Make sure window stays on top and visible
            self.show()
            self.raise_()
            self.activateWindow()
            event.accept()
    
    def mouseMoveEvent(self, event: QMouseEvent):
        """Handle mouse move - if dragging, move the bubble"""
        if self.dragging and event.buttons() == Qt.MouseButton.LeftButton:
            # Check if mouse has moved (any movement = drag, not click)
            move_distance = (event.globalPosition().toPoint() - self.drag_start_pos).manhattanLength()
            if move_distance > 3:  # Even small movement = drag
                self.has_moved = True  # Mark as drag, not click
                new_pos = event.globalPosition().toPoint() - self.drag_position
                self.move(new_pos)
                # Increase opacity during drag for visibility
                self.setWindowOpacity(0.7)
                # Keep window visible and on top during drag
                self.show()
                self.raise_()
                self.activateWindow()
            event.accept()
    
    def mouseReleaseEvent(self, event: QMouseEvent):
        """Handle mouse release - toggle service only if it was a click (not a drag)"""
        if event.button() == Qt.MouseButton.LeftButton:
            was_dragging = self.dragging
            had_moved = self.has_moved  # Save state before resetting
            self.dragging = False
            
            # Restore normal opacity if we were dragging
            if had_moved:
                self.setWindowOpacity(1.0)  # Keep it fully visible
            
            # Only toggle if it was a PURE CLICK (no movement at all)
            # If has_moved is False, it means mouse didn't move = it was a click
            if was_dragging and not had_moved:
                # This was a pure click (press and release without moving), toggle the service
                self._toggle_service()
            
            # Reset movement flag for next time
            self.has_moved = False
            
            # Make sure window stays visible after release
            self.show()
            self.raise_()
            self.activateWindow()
            self.update()  # Force repaint
            event.accept()
    
    def _toggle_service(self):
        """Toggle the service on/off"""
        if self.service.is_running:
            self.service.stop()
            print("AI Clean Mic: Stopped")
        else:
            self.service.start()
            print("AI Clean Mic: Started")
        
        self.update()  # Update visual state
    
    def enterEvent(self, event):
        """Increase opacity on hover"""
        self.setWindowOpacity(1.0)  # Fully visible on hover
        super().enterEvent(event)
    
    def leaveEvent(self, event):
        """Restore opacity when not hovering"""
        self.setWindowOpacity(1.0)  # Keep it fully visible (no transparency)
        super().leaveEvent(event)


class SettingsDialog(QDialog):
    """Minimal settings window"""
    
    def __init__(self, service: AICleanMicService, parent=None):
        super().__init__(parent)
        self.service = service
        self.setWindowTitle("AI Clean Mic Settings")
        self.setFixedSize(400, 300)
        
        layout = QVBoxLayout()
        layout.setSpacing(15)
        layout.setContentsMargins(20, 20, 20, 20)
        
        # Title
        title = QLabel("AI Clean Mic")
        title.setStyleSheet("font-size: 18px; font-weight: bold;")
        layout.addWidget(title)
        
        # Input device selection
        device_layout = QHBoxLayout()
        device_label = QLabel("Input Device:")
        device_label.setFixedWidth(120)
        self.device_combo = QComboBox()
        self._populate_devices()
        device_layout.addWidget(device_label)
        device_layout.addWidget(self.device_combo)
        layout.addLayout(device_layout)
        
        # Noise removal toggle
        self.noise_removal_check = QCheckBox("Noise Removal")
        self.noise_removal_check.setChecked(service.noise_removal)
        self.noise_removal_check.stateChanged.connect(self._on_noise_removal_changed)
        layout.addWidget(self.noise_removal_check)
        
        # Voice enhancement toggle
        self.voice_enhancement_check = QCheckBox("Voice Enhancement")
        self.voice_enhancement_check.setChecked(service.voice_enhancement)
        self.voice_enhancement_check.stateChanged.connect(self._on_voice_enhancement_changed)
        layout.addWidget(self.voice_enhancement_check)
        
        # Launch on startup (placeholder - requires platform-specific implementation)
        self.launch_startup_check = QCheckBox("Launch On Startup")
        self.launch_startup_check.setEnabled(False)  # Not implemented yet
        layout.addWidget(self.launch_startup_check)
        
        layout.addStretch()
        
        # Status label
        self.status_label = QLabel("Status: Running" if service.is_running else "Status: Stopped")
        self.status_label.setStyleSheet("color: #666;")
        layout.addWidget(self.status_label)
        
        # Close button
        close_btn = QPushButton("Close")
        close_btn.clicked.connect(self.accept)
        layout.addWidget(close_btn)
        
        self.setLayout(layout)
        
        # Update timer
        self.update_timer = QTimer()
        self.update_timer.timeout.connect(self._update_status)
        self.update_timer.start(1000)  # Update every second
    
    def _populate_devices(self):
        """Populate input device list"""
        from audio_processing.audio_capture import AudioCapture
        capture = AudioCapture()
        devices = capture.list_devices()
        
        self.device_combo.clear()
        for device in devices:
            self.device_combo.addItem(device['name'], device['index'])
        
        if self.service.input_device is not None:
            index = self.device_combo.findData(self.service.input_device)
            if index >= 0:
                self.device_combo.setCurrentIndex(index)
    
    def _on_noise_removal_changed(self, state):
        """Handle noise removal toggle"""
        enabled = state == Qt.CheckState.Checked.value
        self.service.set_noise_removal(enabled)
    
    def _on_voice_enhancement_changed(self, state):
        """Handle voice enhancement toggle"""
        enabled = state == Qt.CheckState.Checked.value
        self.service.set_voice_enhancement(enabled)
    
    def _update_status(self):
        """Update status label"""
        if self.service.is_running:
            stats = self.service.get_stats()
            self.status_label.setText(
                f"Status: Running | Latency: {stats.get('avg_latency_ms', 0):.1f}ms"
            )
        else:
            self.status_label.setText("Status: Stopped")


def create_ui(service: AICleanMicService) -> QApplication:
    """Create and setup the UI application with floating bubble"""
    app = QApplication(sys.argv)
    app.setQuitOnLastWindowClosed(False)
    
    # Create floating bubble
    print("\n🔵 Creating floating bubble...")
    bubble = None
    try:
        bubble = FloatingBubble(service)
        
        # Show and activate multiple times to ensure visibility
        bubble.show()
        bubble.raise_()
        bubble.activateWindow()
        bubble.setWindowState(bubble.windowState() & ~Qt.WindowState.WindowMinimized)
        
        # Force update
        QApplication.processEvents()
        
        # Show again after processing events
        bubble.show()
        bubble.raise_()
        
        # Add delayed checks to ensure it stays visible
        def check_visibility():
            if bubble and not bubble.isVisible():
                print("⚠️  Bubble disappeared, restoring...")
                bubble.show()
                bubble.raise_()
                bubble.activateWindow()
        
        QTimer.singleShot(1000, check_visibility)
        QTimer.singleShot(3000, check_visibility)
        QTimer.singleShot(5000, check_visibility)
        QTimer.singleShot(7000, check_visibility)  # Check again at 7 seconds
        
        # Add keyboard shortcut to restore bubble (Cmd+Shift+B)
        # Create a global shortcut that works even when window is hidden
        def restore_bubble():
            if bubble:
                print("🔄 Attempting to restore bubble via keyboard shortcut...")
                bubble.show()
                bubble.raise_()
                bubble.activateWindow()
                bubble.setWindowState(bubble.windowState() & ~Qt.WindowState.WindowMinimized)
                QApplication.processEvents()
                print(f"✅ Bubble restore attempted - Visible: {bubble.isVisible()}, Opacity: {bubble.windowOpacity():.2f}")
        
        # Try to create shortcut - might not work if no active window
        try:
            # Create shortcut on the bubble itself so it works globally
            shortcut = QShortcut(QKeySequence("Ctrl+Shift+B"), bubble)
            shortcut.setContext(Qt.ShortcutContext.ApplicationShortcut)  # Global shortcut
            shortcut.activated.connect(restore_bubble)
            print("✅ Keyboard shortcut Cmd+Shift+B registered")
        except Exception as e:
            print(f"⚠️  Could not register keyboard shortcut: {e}")
        
        print("✅ Bubble created and shown!")
        print(f"   Position: ({bubble.x()}, {bubble.y()})")
        print(f"   Size: {bubble.width()}x{bubble.height()}")
        print(f"   Visible: {bubble.isVisible()}")
        print(f"   Opacity: {bubble.windowOpacity()}")
        print(f"   Window flags: {bubble.windowFlags()}")
        print("\n💡 If bubble disappears:")
        print("   → Press Cmd+Shift+B to restore it")
        print("   → Or check terminal for warnings")
    except Exception as e:
        print(f"❌ Error creating bubble: {e}")
        import traceback
        traceback.print_exc()
    
    # Create system tray icon for settings/quit (optional)
    tray = None
    if QSystemTrayIcon.isSystemTrayAvailable():
        tray = QSystemTrayIcon()
        
        # Create a simple icon
        pixmap = QPixmap(16, 16)
        pixmap.fill(QColor(60, 120, 200))
        tray.setIcon(QIcon(pixmap))
        tray.setToolTip("AI Clean Mic - Right-click for menu")
        
        # Create context menu
        menu = QMenu()
        
        # Show bubble action (to restore if it disappears)
        def show_bubble():
            if bubble:
                print("🔄 Attempting to restore bubble via menu...")
                bubble.show()
                bubble.raise_()
                bubble.activateWindow()
                bubble.setWindowState(bubble.windowState() & ~Qt.WindowState.WindowMinimized)
                bubble.move(bubble.x(), bubble.y())  # Force position update
                QApplication.processEvents()
                print(f"✅ Bubble restore attempted - Visible: {bubble.isVisible()}, Opacity: {bubble.windowOpacity():.2f}")
            else:
                print("❌ Bubble object not found!")
        
        show_bubble_action = menu.addAction("Show Bubble")
        show_bubble_action.triggered.connect(show_bubble)
        
        menu.addSeparator()
        
        # Settings action
        settings_action = menu.addAction("Settings...")
        settings_dialog = None
        
        def show_settings():
            nonlocal settings_dialog
            if settings_dialog is None:
                settings_dialog = SettingsDialog(service)
            settings_dialog.show()
            settings_dialog.raise_()
            settings_dialog.activateWindow()
            settings_dialog.setFocus()
        
        settings_action.triggered.connect(show_settings)
        menu.addSeparator()
        
        # Quit action
        quit_action = menu.addAction("Quit")
        quit_action.triggered.connect(app.quit)
        
        tray.setContextMenu(menu)
        
        # Also restore bubble when tray icon is clicked
        tray.activated.connect(lambda reason: show_bubble() if reason == QSystemTrayIcon.ActivationReason.Trigger else None)
        
        tray.show()
    
    # Print instructions
    print("\n" + "="*70)
    print(" " * 25 + "AI CLEAN MIC")
    print("="*70)
    print("\n📍 FLOATING BUBBLE UI")
    print("   → Look for a small bubble on your screen (center)")
    print("   → RED = Active (processing audio)")
    print("   → GRAY = Inactive (stopped)")
    print("   → CLICK the bubble to toggle on/off")
    print("   → DRAG the bubble to move it around")
    print("\n🔧 IF BUBBLE DISAPPEARS:")
    print("   → Look at the TOP-RIGHT of your screen")
    print("   → Find the small BLUE SQUARE icon in the menu bar")
    print("   → RIGHT-CLICK it → 'Show Bubble' to restore")
    print("   → OR LEFT-CLICK it to restore bubble")
    print("\n💡 The service keeps running even if bubble disappears!")
    print("="*70 + "\n")
    
    return app

