// Stub: tools/video-editor.mjs (Android/Termux port)
// @ffmpeg-installer/ffmpeg does not support android-arm64, so the real
// ffmpeg-based video editor is replaced with a no-op stub. server.js
// registers this as the 'video-editor' tool; calls return an error.
export async function videoEditor(args) {
  const op = args?.op || args?.operation || 'info';
  return {
    success: false,
    error: 'video-editor disabled on android-arm64: fluent-ffmpeg / @ffmpeg-installer/ffmpeg not supported',
    op,
    available: ['info', 'trim', 'concat', 'text-overlay', 'thumbnail', 'audio-extract', 'watermark', 'speed', 'gif'],
  };
}

export default videoEditor;
