import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

const CEL_VERTEX = `
  varying vec3 vNormal;
  varying vec3 vViewPos;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CEL_FRAGMENT = `
  uniform vec3 uLit;
  uniform vec3 uMid;
  uniform vec3 uShade;
  uniform vec3 uLight;
  varying vec3 vNormal;
  varying vec3 vViewPos;

  void main() {
    vec3 n = normalize(vNormal);
    vec3 l = normalize(uLight);
    vec3 v = normalize(vViewPos);
    float d = dot(n, l);

    vec3 col;
    if (d > 0.48) {
      col = uLit;
    } else if (d > -0.05) {
      col = uMid;
    } else {
      col = uShade;
    }

    float rim = 1.0 - max(dot(v, n), 0.0);
    if (rim > 0.76 && d > 0.0) {
      col = mix(col, uLit, 0.5);
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

const INK_VERTEX = `
  uniform float uStroke;
  void main() {
    vec3 pos = position + normal * uStroke;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const INK_FRAGMENT = `
  uniform vec3 uInk;
  void main() {
    gl_FragColor = vec4(uInk, 1.0);
  }
`;

function makeCelMat(lit, mid, shade) {
  return new THREE.ShaderMaterial({
    vertexShader: CEL_VERTEX,
    fragmentShader: CEL_FRAGMENT,
    uniforms: {
      uLit: { value: new THREE.Color(lit) },
      uMid: { value: new THREE.Color(mid) },
      uShade: { value: new THREE.Color(shade) },
      uLight: { value: new THREE.Vector3(-0.6, 0.8, 0.9) },
    },
  });
}

function makeCelMesh(geo, mat, stroke = 0.04, inkColor = '#0e0f0c') {
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(geo, mat);
  const outlineMat = new THREE.ShaderMaterial({
    vertexShader: INK_VERTEX,
    fragmentShader: INK_FRAGMENT,
    uniforms: {
      uStroke: { value: stroke },
      uInk: { value: new THREE.Color(inkColor) },
    },
    side: THREE.BackSide,
  });
  const outline = new THREE.Mesh(geo, outlineMat);
  group.add(mesh);
  group.add(outline);
  return group;
}

/**
 * WiseParallax3DCanvas — Integrated 3D Cel-Shaded Parallax Scene
 * using Wise's exact palette (#9fe870 Bright Green, #163300 Forest Green,
 * #ffeb69 Bright Yellow, #a0e1e1 Bright Blue) that responds smoothly to page scroll & mouse depth.
 */
export default function WiseParallax3DCanvas({ activeIndex = 0 }) {
  const mountRef = useRef(null);
  const activeIdxRef = useRef(activeIndex);
  activeIdxRef.current = activeIndex;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let width = container.clientWidth || window.innerWidth;
    let height = container.clientHeight || 680;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    camera.position.set(0, 0, 12.5);

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setSize(width, height);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      container.innerHTML = '';
      container.appendChild(renderer.domElement);
    } catch {
      return;
    }

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    // Wise Palette Cel Materials
    const limeMat = makeCelMat('#cdffad', '#9fe870', '#65cf21');
    const forestMat = makeCelMat('#2c6600', '#1e4402', '#0f2400');
    const yellowMat = makeCelMat('#fff5a6', '#ffeb69', '#dfc526');
    const aquaMat = makeCelMat('#cef3f3', '#a0e1e1', '#5cb8b8');
    const creamMat = makeCelMat('#ffffff', '#e8ebe6', '#cbd2c6');

    // 1. Central 3D Chrono-Lens Sculpture (positioned cleanly in the hero spatial gap)
    const chronoGroup = new THREE.Group();
    chronoGroup.position.set(-0.6, 0.25, -1.2);
    rootGroup.add(chronoGroup);

    // Outer Wise Lime Torus Ring
    const outerRingGeo = new THREE.TorusGeometry(1.65, 0.22, 18, 56);
    const outerRing = makeCelMesh(outerRingGeo, limeMat, 0.04, '#091700');
    chronoGroup.add(outerRing);

    // Inner Tilted Aqua Gyro Ring
    const innerRingGeo = new THREE.TorusGeometry(1.12, 0.14, 16, 48);
    const innerRing = makeCelMesh(innerRingGeo, aquaMat, 0.035, '#091700');
    innerRing.rotation.x = Math.PI * 0.32;
    chronoGroup.add(innerRing);

    // Core Faceted Lens Sphere
    const coreGeo = new THREE.IcosahedronGeometry(0.62, 1);
    const coreMesh = makeCelMesh(coreGeo, yellowMat, 0.038, '#091700');
    chronoGroup.add(coreMesh);

    // 2. Multi-Layer Parallax Floating 3D Tokens (move at distinct scroll speeds)
    const parallaxNodes = [];

    const addToken = (geo, mat, pos, rot, parallaxFactor, floatSpeed) => {
      const mesh = makeCelMesh(geo, mat, 0.036, '#091700');
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.rotation.set(rot[0], rot[1], rot[2]);
      rootGroup.add(mesh);
      parallaxNodes.push({
        mesh,
        basePos: mesh.position.clone(),
        parallaxFactor,
        floatSpeed,
      });
    };

    // Foreground fast-parallax tokens
    addToken(
      new THREE.OctahedronGeometry(0.46, 0),
      limeMat,
      [-5.6, 2.1, 1.2],
      [0.4, 0.6, 0.2],
      1.8,
      1.2
    );
    addToken(
      new THREE.DodecahedronGeometry(0.42, 0),
      yellowMat,
      [-4.8, -2.1, 0.8],
      [0.2, 0.8, -0.4],
      1.5,
      0.95
    );
    addToken(
      new THREE.TorusGeometry(0.38, 0.12, 12, 32),
      aquaMat,
      [5.4, 2.3, 0.5],
      [0.7, 0.3, 0.5],
      2.1,
      1.1
    );
    addToken(
      new THREE.BoxGeometry(0.48, 0.48, 0.48),
      creamMat,
      [0.5, -2.3, 0.6],
      [0.5, 0.5, 0.3],
      1.35,
      1.3
    );
    addToken(
      new THREE.IcosahedronGeometry(0.36, 0),
      forestMat,
      [-1.8, 2.5, -0.5],
      [0.1, 0.4, 0.8],
      0.9,
      0.85
    );
    addToken(
      new THREE.CylinderGeometry(0.38, 0.38, 0.16, 24),
      limeMat,
      [5.1, -2.0, 0.4],
      [0.9, 0.2, -0.5],
      1.65,
      1.05
    );

    let scrollY = window.scrollY || 0;
    let targetScrollY = scrollY;
    let mouseX = 0;
    let mouseY = 0;
    let curMouseX = 0;
    let curMouseY = 0;
    let rafId;
    const clock = new THREE.Clock();

    const onScroll = () => {
      targetScrollY = window.scrollY || 0;
    };

    const onMouseMove = (e) => {
      mouseX = (e.clientX / window.innerWidth - 0.5) * 2;
      mouseY = -(e.clientY / window.innerHeight - 0.5) * 2;
    };

    const onResize = () => {
      if (!container) return;
      width = container.clientWidth || window.innerWidth;
      height = container.clientHeight || 680;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('resize', onResize);

    const animate = () => {
      const t = clock.getElapsedTime();
      scrollY += (targetScrollY - scrollY) * 0.08;
      curMouseX += (mouseX - curMouseX) * 0.06;
      curMouseY += (mouseY - curMouseY) * 0.06;

      const scrollProgress = scrollY / 600;
      const presetOffset = activeIdxRef.current * 0.35;

      // Central Chrono-Lens responds to both scroll parallax & selected preset
      chronoGroup.position.y = 0.25 + scrollProgress * 1.35 + Math.sin(t * 1.1) * 0.12;
      chronoGroup.rotation.y = t * 0.28 + curMouseX * 0.35 + presetOffset + scrollProgress * 0.9;
      chronoGroup.rotation.x = curMouseY * 0.25 + scrollProgress * 0.45;
      innerRing.rotation.z = -t * 0.55 - scrollProgress * 1.2;
      coreMesh.rotation.y = -t * 0.7;

      // Multi-speed depth parallax for floating tokens
      parallaxNodes.forEach((node, idx) => {
        node.mesh.position.y =
          node.basePos.y +
          scrollProgress * node.parallaxFactor +
          Math.sin(t * node.floatSpeed + idx * 1.4) * 0.14;
        node.mesh.position.x =
          node.basePos.x + curMouseX * (0.25 * node.parallaxFactor);
        node.mesh.rotation.x += 0.005;
        node.mesh.rotation.y += 0.007;
      });

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(rafId);
      renderer.dispose();
    };
  }, []);

  return <div ref={mountRef} className="wise-3d-parallax-canvas" aria-hidden="true" />;
}
