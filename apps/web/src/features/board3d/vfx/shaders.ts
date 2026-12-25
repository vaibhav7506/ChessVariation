import * as THREE from 'three';

/**
 * Custom GLSL shader painting branching incandescent golden crack veins that
 * ignite from bottom to top over a marble or ebony piece surface.
 * Outputs HDR values (> 1.0) on veins so UnrealBloomPass blooms ONLY the gold.
 */
export function createVeinIgnitionMaterial(
  veinMask: THREE.Texture,
  baseColorHex: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uVeinMask: { value: veinMask },
      uBaseColor: { value: new THREE.Color(baseColorHex) },
      uGoldColor: { value: new THREE.Color(0xffc94a) },
      uHotCore: { value: new THREE.Color(0xfff3c0) },
      uProgress: { value: 0.0 },
      uGoldFill: { value: 0.0 },
      uIntensity: { value: 2.2 },
      uOpacity: { value: 1.0 },
      uMinY: { value: 0.1 },
      uMaxY: { value: 1.1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vLocalY;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vLocalY = position.y;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uVeinMask;
      uniform vec3 uBaseColor;
      uniform vec3 uGoldColor;
      uniform vec3 uHotCore;
      uniform float uProgress;
      uniform float uGoldFill;
      uniform float uIntensity;
      uniform float uOpacity;
      uniform float uMinY;
      uniform float uMaxY;
      varying vec2 vUv;
      varying float vLocalY;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        float h = clamp((vLocalY - uMinY) / max(0.001, (uMaxY - uMinY)), 0.0, 1.0);
        float wave = smoothstep(h - 0.18, h + 0.05, uProgress * 1.15);
        float vein = texture2D(uVeinMask, vUv * vec2(1.4, 1.2)).r;
        float sharpVein = smoothstep(0.28, 0.78, vein) * wave;

        // Simple studio key + Fresnel rim so the shader reads solidly in 3D
        vec3 n = normalize(vNormalView);
        vec3 v = normalize(vViewPos);
        vec3 l = normalize(vec3(0.45, 0.8, 0.5));
        float diff = 0.35 + 0.65 * max(dot(n, l), 0.0);
        float fres = pow(1.0 - max(dot(n, v), 0.0), 2.5);

        vec3 stone = uBaseColor * diff + vec3(0.22, 0.18, 0.12) * fres;
        vec3 molten = mix(uGoldColor * (0.8 + 0.45 * diff), uHotCore * 1.1, fres * 0.5);
        vec3 body = mix(stone, molten, uGoldFill);

        vec3 crackGlow = mix(uGoldColor, uHotCore, sharpVein) * sharpVein * uIntensity;
        vec3 finalColor = body + crackGlow;
        gl_FragColor = vec4(finalColor, uOpacity);
      }
    `,
    transparent: true,
    depthWrite: true,
  });
}

/**
 * Overhead additive volumetric spotlight cone with smooth vertical & Fresnel
 * edge falloff illuminating the square during the Hidden Queen reveal.
 */
export function createSpotlightConeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xffd268) },
      uOpacity: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        float vertFade = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
        float edge = abs(dot(normalize(vNormalView), normalize(vViewPos)));
        float softEdge = pow(edge, 1.85);
        float alpha = vertFade * softEdge * uOpacity;
        gl_FragColor = vec4(uColor * (0.9 + 0.6 * vertFade), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Animated helical golden ribbon shader wrapping the levitating piece.
 */
export function createRibbonMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xffcc52) },
      uHot: { value: new THREE.Color(0xfff5cb) },
      uHead: { value: 0.0 },
      uTail: { value: 0.0 },
      uOpacity: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uHot;
      uniform float uHead;
      uniform float uTail;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float show = smoothstep(uTail - 0.06, uTail + 0.08, vUv.x)
                   * smoothstep(uHead + 0.06, uHead - 0.08, vUv.x);
        float core = 1.0 - abs(vUv.y - 0.5) * 2.0;
        core = pow(max(core, 0.0), 1.4);
        vec3 col = mix(uColor, uHot, core * 0.7) * 1.9;
        gl_FragColor = vec4(col, show * core * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Soft additive golden shockwave ring expanding across neighboring tiles.
 */
export function createShockwaveRingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xffcf5a) },
      uOpacity: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float d = length(vUv - vec2(0.5)) * 2.0;
        float ring = smoothstep(0.62, 0.80, d) * smoothstep(1.0, 0.83, d);
        vec3 col = uColor * (1.2 + ring * 1.1);
        gl_FragColor = vec4(col, ring * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
