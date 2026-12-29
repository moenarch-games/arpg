// Fire and poison without textures: small shaders on a few quads. Both read one clock, so a
// paused game holds still.
import * as THREE from "three";
import type { Flame } from "./crypt-layout.ts";

const NOISE = /* glsl */ `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
`;

/** Every flame of the crypt as one draw: quads that turn to the camera and burn by themselves. */
export function createFlames(flames: readonly Flame[]) {
  const quad = new THREE.PlaneGeometry(1, 1.7);
  quad.translate(0, 0.62, 0);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { clock: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 at;
      varying float own;
      void main() {
        vec4 foot = modelViewMatrix * instanceMatrix * vec4(0, 0, 0, 1);
        float size = length(instanceMatrix[0].xyz);
        at = uv;
        own = dot(instanceMatrix[3].xyz, vec3(3.7, 1.3, 5.1));
        // Upright on the screen, and a little towards the camera so that the bowl does not cut it.
        foot.xyz += normalize(-foot.xyz) * size * 0.3;
        gl_Position = projectionMatrix * (foot + vec4(position.xy * size, 0, 0));
      }`,
    fragmentShader: /* glsl */ `
      uniform float clock;
      varying vec2 at;
      varying float own;
      ${NOISE}
      void main() {
        float t = clock * 1.6 + own;
        vec2 p = vec2((at.x - 0.5) * 2.0, at.y);
        p.x += (noise(vec2(p.x * 1.5 + own, p.y * 2.4 - t * 2.1)) - 0.5) * 0.75 * p.y;
        float lick = noise(vec2(p.x * 3.0 + own, p.y * 3.2 - t * 3.0));
        float width = 0.62 * (1.0 - p.y) * smoothstep(-0.05, 0.16, p.y) + 0.03;
        float body = smoothstep(width, width * 0.25, abs(p.x)) * smoothstep(1.0, 0.35, p.y + lick * 0.45);
        vec3 colour = mix(vec3(1.0, 0.18, 0.02), vec3(1.0, 0.75, 0.30), smoothstep(0.25, 0.95, body));
        gl_FragColor = vec4(colour * body * 1.15, body);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.InstancedMesh(quad, material, Math.max(1, flames.length));
  mesh.count = flames.length;
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  const matrix = new THREE.Matrix4();
  const place = (index: number, share: number) => {
    const { position, size } = flames[index]!;
    matrix.makeScale(size * share, size * share, size * share).setPosition(...position);
    mesh.setMatrixAt(index, matrix);
    mesh.instanceMatrix.needsUpdate = true;
  };
  flames.forEach((_, index) => place(index, 1));
  return {
    mesh,
    /** Lets a flame go down with its wall: 1 burns, 0 is out. */
    place,
    burn: (seconds: number) => {
      material.uniforms.clock!.value = seconds;
    },
    dispose() {
      mesh.dispose();
      quad.dispose();
      material.dispose();
    },
  };
}

/** A pool of poison: a ragged puddle that seethes, with vapour over it. */
export function createPoison() {
  const clock = { value: 0 };
  const flat = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
  const puddle = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { clock },
    vertexShader: /* glsl */ `
      varying vec2 at;
      varying vec2 ground;
      void main() {
        at = position.xz;
        ground = (modelMatrix * vec4(position, 1)).xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1);
      }`,
    fragmentShader: /* glsl */ `
      uniform float clock;
      varying vec2 at;
      varying vec2 ground;
      ${NOISE}
      // Bubbles: one a cell, each growing and bursting in its own time.
      float bubble(vec2 p, float t) {
        vec2 cell = floor(p);
        float ring = 0.0;
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
          vec2 c = cell + vec2(x, y);
          float h = hash(c), age = fract(t * (0.25 + 0.3 * h) + h * 7.0);
          float d = length(p - c - 0.5 - 0.3 * vec2(hash(c + 3.0) - 0.5, hash(c + 9.0) - 0.5));
          float r = 0.06 + 0.26 * age * h;
          ring += smoothstep(0.03, 0.0, abs(d - r)) * smoothstep(1.0, 0.7, age) * 0.6 + 0.3 * smoothstep(r, 0.0, d) * (1.0 - age);
        }
        return ring;
      }
      void main() {
        float edge = length(at) + (noise(ground * 5.0) - 0.5) * 0.16 + (noise(ground * 17.0) - 0.5) * 0.05;
        float wet = smoothstep(1.0, 0.93, edge);
        float swirl = noise(ground * 3.5 + vec2(clock * 0.16, -clock * 0.11)) * 0.6 + noise(ground * 9.0 - clock * 0.12) * 0.4;
        vec3 colour = mix(vec3(0.012, 0.030, 0.010), vec3(0.085, 0.185, 0.022), smoothstep(0.35, 0.8, swirl));
        colour += vec3(0.20, 0.36, 0.07) * bubble(ground * 6.5, clock) * 0.55;
        colour *= mix(0.45, 1.0, smoothstep(0.98, 0.80, edge));
        gl_FragColor = vec4(colour, wet * 0.95);
        #include <colorspace_fragment>
      }`,
  });
  const billow = new THREE.PlaneGeometry(1, 1);
  const vapour = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { clock },
    vertexShader: /* glsl */ `
      uniform float clock;
      varying vec2 at;
      varying float age;
      varying float own;
      void main() {
        own = fract(dot(instanceMatrix[3].xyz, vec3(12.9, 4.1, 78.2)));
        age = fract(clock * 0.22 + own);
        vec4 foot = modelViewMatrix * instanceMatrix * vec4(sin(own * 40.0 + clock * 0.5) * 0.12, age * 0.75, 0, 1);
        at = uv - 0.5;
        gl_Position = projectionMatrix * (foot + vec4(position.xy * (0.35 + age * 0.65), 0, 0));
      }`,
    fragmentShader: /* glsl */ `
      uniform float clock;
      varying vec2 at;
      varying float age;
      varying float own;
      ${NOISE}
      void main() {
        float soft = smoothstep(0.5, 0.05, length(at));
        float wisp = noise(at * 5.0 + vec2(own * 30.0, -clock * 0.5));
        float strength = soft * smoothstep(0.25, 0.8, wisp) * smoothstep(0.0, 0.2, age) * smoothstep(1.0, 0.45, age);
        gl_FragColor = vec4(0.24, 0.40, 0.11, strength * 0.32);
        #include <colorspace_fragment>
      }`,
  });
  return {
    seethe: (seconds: number) => {
      clock.value = seconds;
    },
    pool(radius: number) {
      const group = new THREE.Group();
      const surface = new THREE.Mesh(flat, puddle);
      surface.scale.set(radius, 1, radius);
      surface.position.y = 0.016;
      surface.renderOrder = 1;
      const puffs = new THREE.InstancedMesh(billow, vapour, 9);
      const matrix = new THREE.Matrix4();
      for (let index = 0; index < 9; index += 1) {
        const angle = index * 2.4;
        const out = radius * 0.8 * Math.sqrt((index + 0.5) / 9);
        matrix.makeTranslation(Math.cos(angle) * out, 0.1, Math.sin(angle) * out);
        puffs.setMatrixAt(index, matrix);
      }
      puffs.frustumCulled = false;
      puffs.renderOrder = 3;
      group.add(surface, puffs);
      return group;
    },
    dispose() {
      for (const part of [flat, puddle, billow, vapour]) part.dispose();
    },
  };
}
