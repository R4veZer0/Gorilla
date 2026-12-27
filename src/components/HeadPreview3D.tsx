import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

interface HeadPreview3DProps {
  faceCanvas: HTMLCanvasElement | null;
  revision: number;
}

export const HeadPreview3D: React.FC<HeadPreview3DProps> = ({ faceCanvas, revision }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textureRef = useRef<THREE.CanvasTexture | null>(null);
  const meshRef = useRef<THREE.Mesh | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = container.clientWidth || 280;
    const height = container.clientHeight || 280;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#181818');

    const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 100);
    camera.position.set(0, 0.05, 3.1);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // Soft studio lighting
    const ambient = new THREE.AmbientLight(0xffffff, 0.85);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xfff5eb, 0.9);
    keyLight.position.set(2, 2, 3);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60cdff, 0.35);
    rimLight.position.set(-2, 1, -2);
    scene.add(rimLight);

    // Slightly elongated head-shaped sphere
    const geometry = new THREE.SphereGeometry(0.95, 48, 48);
    geometry.scale(0.84, 1.08, 0.92);

    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      metalness: 0.02,
    });

    const headMesh = new THREE.Mesh(geometry, material);
    // Rotate so UV center faces camera
    headMesh.rotation.y = -Math.PI / 2;
    scene.add(headMesh);
    meshRef.current = headMesh;

    let isDragging = false;
    let prevX = 0;
    let prevY = 0;
    let rotY = -Math.PI / 2;
    let rotX = 0;

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      prevX = e.clientX;
      prevY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - prevX;
      const dy = e.clientY - prevY;
      prevX = e.clientX;
      prevY = e.clientY;
      rotY += dx * 0.01;
      rotX = Math.max(-0.5, Math.min(0.5, rotX + dy * 0.008));
      headMesh.rotation.y = rotY;
      headMesh.rotation.x = rotX;
    };
    const onPointerUp = () => {
      isDragging = false;
    };

    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      geometry.dispose();
      material.dispose();
      textureRef.current?.dispose();
      renderer.dispose();
    };
  }, []);

  useEffect(() => {
    if (!faceCanvas || !meshRef.current) return;
    const mat = meshRef.current.material as THREE.MeshStandardMaterial;

    if (!textureRef.current) {
      const tex = new THREE.CanvasTexture(faceCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      textureRef.current = tex;
      mat.map = tex;
      mat.needsUpdate = true;
    } else {
      textureRef.current.image = faceCanvas;
      textureRef.current.needsUpdate = true;
    }
  }, [faceCanvas, revision]);

  return (
    <div className="relative rounded-xl overflow-hidden border border-white/[0.1] bg-[#181818]">
      <div ref={containerRef} className="w-full h-64 cursor-grab active:cursor-grabbing" />
      <div className="absolute bottom-2 left-2 right-2 text-center pointer-events-none">
        <span className="text-[10px] px-2 py-0.5 rounded-full bg-black/60 text-white/75">
          Drag to rotate 3D head preview
        </span>
      </div>
    </div>
  );
};
