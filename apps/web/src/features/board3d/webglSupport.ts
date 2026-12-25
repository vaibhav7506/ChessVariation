/**
 * Safely detects WebGL2 support without throwing in jsdom, headless browsers,
 * or devices without GPU acceleration.
 */
export function detectWebGL2Support(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return false;
  }
  // Avoid triggering noisy jsdom "not implemented: getContext" errors.
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', {
      failIfMajorPerformanceCaveat: false,
    });
    if (gl === null) {
      return false;
    }
    const loseExt = gl.getExtension('WEBGL_lose_context');
    loseExt?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/**
 * Heuristic for software/low-end renderers where selective bloom pass can be
 * skipped to preserve smooth interactive frame rates.
 */
export function shouldEnableBloom(gl: WebGL2RenderingContext | WebGLRenderingContext): boolean {
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg === null) {
      return true;
    }
    const renderer = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));
    if (/swiftshader|llvmpipe|software/i.test(renderer)) {
      return false;
    }
    return true;
  } catch {
    return true;
  }
}
