"""
Virtual microphone drivers
Platform-specific implementations
"""

import platform

if platform.system() == 'Darwin':
    from .macos_virtual_mic import MacOSVirtualMic as VirtualMic
elif platform.system() == 'Windows':
    from .windows_virtual_mic import WindowsVirtualMic as VirtualMic
else:
    raise NotImplementedError(f"Platform {platform.system()} not supported")

__all__ = ['VirtualMic']

